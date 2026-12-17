# Stripe integration plan: council payments

Status: draft for owner review, 17/12/2026.
Part of [CIVICMAPS-PAY-PLAN.md](CIVICMAPS-PAY-PLAN.md): Stripe Connect is the first transaction provider behind CivicMAPS Pay. Costs, other providers, the card surcharge ban and naming are covered there.
Scope: Payments, Connect, Invoicing, Tax and Terminal for PlateWatch councils.
Sources: owner decisions of 16–17/12/2026, Stripe's Connect guidance and current docs.stripe.com pages (linked inline).
The Stripe implementation planner API is not enabled on the platform account, so this plan was put together by hand from the same guidance.

## Owner decisions this plan rests on

- **Stripe Connect with direct charges** on each council's own connected account (16/12/2026). The council is merchant of record: its name is on the receipt and the bank statement.
- **Full Stripe Dashboard for councils** (17/12/2026). Council finance staff log in to dashboard.stripe.com for refunds, disputes, payouts and reconciliation.
- **No PlateWatch fees to councils for the payment system** (17/12/2026). The owner's reason: past tenders have been won with payment systems supplied at no cost to the council. PlateWatch takes no application fee on council payments.
- **The public look-up page** takes a number plate and an infringement number, with Pay now and Review. The customer pack is only the photos attached to the notice and a copy of the notice.
- **Tenancy:** each council is its own tenant, with one schema per council branch context. The council's Stripe account id lives in the shared control schema, next to the council record.

## A. Account configuration

| Setting | Value |
|---|---|
| Accounts API | `/v2/core/accounts` (Accounts v2; no legacy `type`) |
| Dashboard | Full Stripe Dashboard: councils have independent access (`dashboard: "full"`) |
| Fee collection | Stripe bills each council (`fees_collector: "stripe"`) |
| Negative balance liability | Stripe (`losses_collector: "stripe"`) |
| Configuration | `configuration.merchant` with `card_payments` requested |

Councils are established public bodies with finance teams, so they run their own Stripe operations. This is the one self-serve configuration where full Dashboard access, direct charges and Stripe-managed fees and liability are all supported together. The Dashboard choice is permanent for each account once it is created.

**Compatibility check:** Full Dashboard, Stripe fee collection, Stripe negative balance liability and direct charges is an allowed combination. Invoicing and Billing both work with direct charges.

## B. Charge pattern: direct charges

Every PaymentIntent, Checkout Session, Invoice and Terminal payment is created on the council's account. The server uses the platform key with the `Stripe-Account: acct_…` header. The council provides the service (the infringement, the permit), so it is the merchant of record. Refunds, disputes and Stripe fees all land on the council's own balance. The platform never holds council money.

## C. Council onboarding

Onboarding method: **Stripe-hosted onboarding** through Account Links. A council admin (not an officer) starts it from PlateWatch Settings. Hosted onboarding suits a small number of high-value accounts that are set up once, and Stripe keeps the verification requirements current. Embedded `account_onboarding` stays available if the onboarding should sit inside PlateWatch later.

1. A council admin opens Settings → Payments → "Connect Stripe".
2. The server creates the v2 account (configuration above) and stores the `acct_` id on the council in the control schema.
3. The admin is redirected to an Account Link and completes verification: ABN, responsible officers, bank account.
4. Back in PlateWatch, the server reads the account and checks its capability status (section G).
5. Pay now stays switched off for that council until `card_payments` is `active`.

**Existing Stripe accounts:** a council that already has a Stripe account and wants to use it needs OAuth or a sales-assisted connection. This guide doesn't cover that path, so talk to [Stripe sales](https://stripe.com/contact/sales) if a tender requires it.

## D. Dashboard access

Councils log in at dashboard.stripe.com with their own users. PlateWatch can also create a Dashboard Account Link from Settings as a shortcut. PlateWatch shows the payment status of each infringement, but refunds and disputes are handled in the council's Stripe Dashboard.

## E. Embedded components

Optional with the Full Dashboard; worth adding to the council admin console:

- `notification_banner`: **required** if any component is used. It keeps councils aware of new verification requirements so payments aren't paused.
- `account_management`
- `payments`: full detail is available with direct charges.
- `payouts`

Connect embedded components run in a browser, so they belong in the web admin console, not the officer app.

## F. Webhooks

Use webhooks, with signature verification, as the source of truth for payment and account state. Use a Connect webhook endpoint for events on council accounts. Event handling is detailed at build time.

## G. Gating on onboarding status

Before switching on Pay now, Invoicing or Terminal for a council, check `stripe.v2.core.accounts.retrieve(id)`:

- `configuration.merchant.capabilities.card_payments.status === 'active'`
- `configuration.merchant.capabilities.stripe_balance.payouts.status === 'active'`

Re-check on each account-updated webhook. Never rely on the v1 `charges_enabled` field.

## H. Fees and funds flow

- **Platform fee model:** none. No `application_fee_amount`; the Platform Pricing Tool is not used.
- **Stripe processing fees are still paid by the council**, because Stripe bills them to the council's account. See [stripe.com/pricing](https://stripe.com/pricing).

```
  Member of the public pays $A (infringement)
            │  direct charge on the council's account
            ▼
  ┌──────────────────────────┐
  │  Council (Stripe account) │ ── receives $A minus Stripe processing fees
  └──────────────────────────┘
            │  payout to the council's bank account
            ▼
       Council bank account

  PlateWatch platform: receives $0 from council payments
```

**This conflicts with the owner's "no cost to council" goal.** Councils pay no PlateWatch fee, but they still pay Stripe's processing fees. There are three ways to resolve it, and the owner decides:

1. **The payer covers the fee.** **A card surcharge is no longer allowed:** the Reserve Bank removed surcharging on eftpos, Mastercard and Visa from 1 October 2026. A flat fee charged however someone pays needs legal advice. Account-to-account payments are the lower-cost alternative. See CIVICMAPS-PAY-PLAN.md, sections 2 and 5.
2. **PlateWatch absorbs the fee.** This needs platform-managed pricing (`fees_collector: "application"`). With the Full Dashboard that combination is sales-gated, so it needs a Stripe sales conversation. The self-serve alternative is Express, platform-managed pricing and Stripe negative balance liability with direct charges, which means giving up the Full Dashboard. Either way PlateWatch pays every council's processing fees.
3. **The council absorbs the fee**, as it does with any existing payment provider. This is the current plan's default. The tender can still say "no PlateWatch charges for the payment system".

The Dashboard choice is permanent for each account, so settle this before the first council is onboarded. Projected costs for City of Melbourne and City of Port Phillip are in CIVICMAPS-PAY-PLAN.md, section 6.

## I. PlateWatch revenue

The owner's decision rules out fees on payments. A separate PlateWatch software subscription is a commercial question this plan doesn't settle. If there is one, bill the council through Stripe Billing on the **platform** account, with the council's account as `customer_account`, kept apart from its infringement income.

## Products beyond Connect

### Payments: public look-up page (Pay now)

- **Stripe Checkout Sessions** (hosted, or embedded in the portal page), created on the council's account.
- Line item: the infringement number and offence, with the amount computed **on the server** from the notice record (never taken from the client).
- `metadata`: council id, infringement id, notice number and plate. Use a `client_reference_id` that ties back to the issue record.
- Payment methods: cards and wallets (Apple Pay, Google Pay). eftpos is available for AU cards. Add PayTo or BECS only if councils ask.
- Idempotency key for each infringement and attempt. Mark the notice paid only from the `checkout.session.completed` webhook, and refuse a second payment once the notice is paid.
- Review (request a review) stays inside PlateWatch. It is not a Stripe flow.

### Terminal: officers taking payment in the field

- **Tap to Pay on Android** is generally available in Australia: officers' Android phones take contactless cards, wallets and eftpos, with PIN entry, and no reader hardware. ([docs](https://docs.stripe.com/terminal/payments/setup-reader/tap-to-pay.md?platform=android))
- It needs the native **Terminal Android SDK**. The officer app is Capacitor, so this means a small Capacitor native plugin wrapping the SDK. The Terminal JavaScript SDK only drives internet-connected smart readers.
- With direct charges, the council's account owns locations, readers and connection tokens. The server creates them with the `Stripe-Account` header. ([docs](https://docs.stripe.com/terminal/features/connect.md?connect-charge-type=direct))
- Create one Terminal Location for each council branch, matching the branch context.
- A fallback for officers without a supported phone, or at counters: an M2 Bluetooth reader (native SDK) or an S700 countertop reader.
- Field UI follows the owner's rules: one glanceable screen saying "Tap card", "Paid" or "Declined", with no stacked dialogs.

### Invoicing

- Use Stripe Invoicing on the council's account for permits and for notices sent by post or email that are paid later.
- The hosted invoice page gives a payable link that can go on reminder notices.
- Customers are created on the council's account, one per payer. Never share a customer across councils.

### Tax (GST)

- Infringement penalties are normally outside GST. Permits and some council fees may include GST. **Each council's finance team confirms the GST treatment** of every item it sells.
- Two choices:
  - **Fixed tax rates** (Tax Rate objects on the council's account) for GST-inclusive permits. This is simple and has no extra Stripe fee.
  - **Stripe Tax** (`automatic_tax`, a registration on the council's account) if councils want calculation and reporting automated. It adds a Stripe Tax fee per transaction, which again lands on the council.
- Recommendation: fixed GST rates on permits, and no tax on infringements. Revisit Stripe Tax if councils ask for its reporting.

## J. Implementation order

1. **Platform setup:** confirm the platform profile in the Dashboard (Connect → Settings; platform business type: software for public sector). Use a Stripe sandbox for development, and keep secret keys in the environment's network secrets, never in the code or in variables.
2. **Data model:** a migration adding `stripe_account_id` and `stripe_status` to councils in the control schema, and payment rows (`provider_ref`, `amount`, `status`, `paid_at`) on infringements in each branch schema.
3. **Council onboarding** (sections C and G) in the admin console.
4. **Public Pay now** (Checkout Sessions) plus the webhook endpoint. Mark notices paid only from webhooks, and add tests for paying twice and for a council that isn't ready.
5. **Invoicing** for permits and posted notices, with fixed GST rates.
6. **Terminal:** the Capacitor plugin for Tap to Pay, a connection-token endpoint, and locations for each branch.
7. **Go-live checks:** live keys stored as a network secret, webhook signing secret set, refund and dispute runbook for council finance teams, Radar rules reviewed in each council's Dashboard.

## K. Risk and liability

### Negative balance liability

Stripe (`losses_collector: "stripe"`). When a customer disputes a payment, the disputed amount comes out of the council's balance. If that balance goes negative and can't be recovered, Stripe carries the loss, not PlateWatch.

### Risk management

Stripe Radar runs on each council's account. Councils manage their own Radar rules and dispute evidence in their Dashboard. PlateWatch provides dispute evidence on request: the notice copy and the photos attached at issue, never the extra evidence (owner decision, 16/12/2026).

## L. Why this fits

- Councils are the merchant of record by law, since the penalty is theirs, so direct charges match the real relationship.
- Council finance teams already run payment systems and expect their own Dashboard, reconciliation and payouts.
- PlateWatch never holds council money, which keeps it out of the funds flow and simplifies tenders and audits.
- Taking no platform fee meets the owner's tender position. Stripe's own processing fee is the one remaining cost (section H).

## M. Open questions

1. **Processing fees (section H):** surcharge, PlateWatch absorbs, or council absorbs? Decide before the first council is onboarded.
2. **A PlateWatch subscription** separate from payments: yes or no?
3. **The council's own pay system** (named in the 16/12 decisions, not yet chosen): does Stripe *become* that system for PlateWatch councils, or do we also look up an external council system on first scan?
4. **Terminal hardware:** Tap to Pay on officers' phones only, or readers as well for counters?
5. **GST treatment of permits** and other non-penalty items, confirmed by each council's finance team.
6. **Councils with existing Stripe accounts:** do any tenders require connecting an existing account (OAuth or Stripe sales)?

Separate from Stripe: `server/paymentProvider.ts` is the paid-parking-session lookup used for the officers' payment check (EasyPark, PayStay). It stays as it is. Stripe payments get their own module.
