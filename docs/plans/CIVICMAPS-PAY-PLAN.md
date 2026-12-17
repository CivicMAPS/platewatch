# CivicMAPS Pay: ecosystem payment plan

Status: draft for owner review, 17/12/2026. "CivicMAPS Pay" is a working name (see section 8).
Scope: one payment product for the whole CivicMAPS ecosystem (PlateWatch, EnforcementMAPS, CommandMAPS, permits and other council services), with more than one transaction provider behind it.
Detailed design for the first provider: [STRIPE-INTEGRATION-PLAN.md](STRIPE-INTEGRATION-PLAN.md).
Research was done 17/12/2026 with Firecrawl; sources are linked inline. Prices and rules change, so check them again before a tender.

## 1. Owner direction

- **No CivicMAPS fees to councils for the payment system** (17/12/2026). Tenders have been won with payment systems supplied at no cost to the council.
- **Port Phillip's current comparison point:** its Orikan portal costs the council nothing, because Orikan charges the payer a fee on top of the fine (owner, 17/12/2026).
- **CivicMAPS builds its own payment product for the ecosystem**, and looks at transaction providers other than Stripe (owner, 17/12/2026).
- **Unchanged decisions:** each council is merchant of record and its own tenant; the public look-up page takes a plate and an infringement number, with Pay now and Review; the customer pack is the notice photos and a copy of the notice only.

## 2. What changed on 1 October 2026: card surcharges are banned

The Reserve Bank's final decision ([media release 2026-10](https://www.rba.gov.au/media-releases/2026/mr-26-10.html), 31/03/2026):

- **Surcharging is removed on debit, prepaid and credit cards on eftpos, Mastercard and Visa, from 1 October 2026.** Banks have already switched it off on their own products ([CommBank](https://www.commbank.com.au/business/payments/rba-card-surcharge-reforms.html)).
- **Interchange caps are lower** for domestic cards from 1 October 2026, and a cap on foreign cards starts on 1 April 2027. This should push processing costs down.
- **Not covered:** American Express and other three-party schemes, and account-to-account payments (PayTo, PayID, BPAY).

**What this means:**
- A fee on the payer that applies only to card payments is now a banned surcharge. If Orikan's fee works that way, Port Phillip's "zero cost" setup may no longer be compliant, or may have changed since October. Ask Port Phillip.
- A flat fee charged however someone pays may still be allowed. **Get legal advice (and check ACCC guidance) before relying on it.**
- Account-to-account payments (section 5) are outside the card surcharge rules and cost far less. That makes them the strongest route to "no cost to council".

## 3. What CivicMAPS Pay is

CivicMAPS Pay is a **branded payment layer, not a bank or a payment processor.** Becoming a processor or acquirer is out of the question: it needs a banking or financial services licence, card-scheme membership and APRA supervision.

```
 Public portal · officer app · council console · other CivicMAPS products
                         │
                ┌────────▼─────────┐
                │  CivicMAPS Pay   │  one brand, one payment record per notice,
                │  (payment layer) │  receipts, reconciliation, refunds, audit
                └────────┬─────────┘
          ┌──────────────┼───────────────┬────────────────┐
          ▼              ▼               ▼                ▼
   Stripe Connect   Council's own   Account-to-account   Offline channels
   (platform)       gateway/bank    (PayTo / PayID)      (BPAY, Australia Post,
                    (PayWay,                             cheque: recorded, not
                    Windcave,                            processed)
                    Fat Zebra…)
```

- **One provider interface** (`PaymentProvider` in the server: create a payment, confirm it, refund it, reconcile it). Each council picks a provider in Settings. Its credentials stay server-side in that council's context.
- **One payment record** per notice, whatever the provider: amount, provider, provider reference, status, paid-at time. "Paid" is set only from a confirmed provider event, never from the browser.
- **Money never passes through CivicMAPS.** Every provider settles straight to the council's bank account, so the council stays merchant of record. This keeps CivicMAPS out of anti-money-laundering obligations and holding funds for others.
- **Payment card data never touches CivicMAPS servers.** We use hosted payment pages or fields only, which keeps PCI DSS scope to the lightest level (a self-assessment, SAQ A).
- **Naming:** the existing `server/paymentProvider.ts` is the parking-session lookup (EasyPark and PayStay, for the officer check). The new interface gets a distinct name, such as `server/pay/providers/*.ts`, to avoid confusion.

## 4. Transaction providers compared

| Provider | Model | Indicative cost | Fit for CivicMAPS Pay |
|---|---|---|---|
| **Stripe Connect** | Platform: each council gets a connected account; direct charges | 1.65% + A$0.30 for domestic cards; Tap to Pay 1.65% + A$0.10 + A$0.15; **no Connect fee** when Stripe bills councils ([stripe.com/au/pricing](https://stripe.com/au/pricing), [terminal](https://stripe.com/au/terminal)); custom pricing at volume | **Best for first build:** self-serve onboarding, Tap to Pay on Android, Invoicing, Terminal, good API and test sandbox. Design: [STRIPE-INTEGRATION-PLAN.md](STRIPE-INTEGRATION-PLAN.md) |
| **Westpac PayWay** | The council's own Westpac merchant facility; CivicMAPS integrates through the API | Set by the council's bank agreement (not published) | Common with councils; same-day settlement; **PayTo built in** ([PayWay](https://www.payway.com.au/), [API](https://www.westpac.com.au/business-banking/merchants-and-payments/online-payments/payway-api/)). Good adapter for councils that bank with Westpac |
| **Windcave** | Gateway plus acquiring; strong in parking and government | About 1.70% + A$0.30 on standard card plans; **account-to-account 1.20%, capped at A$3**; monthly and setup fees ([Rocketspark summary](https://support.rocketspark.com/hc/en-us/articles/900002142883-What-payment-gateway-should-I-choose-AU)); negotiable at volume | Parking-industry integrations, EFTPOS hardware, Australia and New Zealand presence ([windcave.com](https://www.windcave.com/)) |
| **Fat Zebra** | Australian gateway; **gateway-only with the council's existing bank** or with Fat Zebra acquiring | Custom; offers interchange-plus ([pricing](https://www.fatzebra.com/platform/pricing)) | Lets a council keep its current bank and pay only a gateway fee. Good "bring your own bank" adapter |
| **Adyen for Platforms** | Enterprise platform with sub-merchants | Interchange-plus; enterprise minimums | Worth a quote once ecosystem volume is large; heavier onboarding |
| **CommBank (CommWeb, BPOINT)** | Council merchant facility | n/a | **Closed to new customers in 2026** while CommBank moves to a new platform ([CommBank](https://www.commbank.com.au/business/payments/take-online-payments.html)). Revisit once that platform is available |
| **PayTo / PayID** (via PayWay, Windcave, Stripe or others) | Account-to-account over the New Payments Platform | Low fixed or capped fee per payment, set by the provider | **Strongest low-cost rail:** no card interchange, outside the card surcharge ban ([AP+](https://www.auspayplus.com.au/solutions/payto)) |

The figures above are published list prices or third-party summaries. Get written quotes at combined ecosystem volume before comparing.

**Recommendation:**
1. **Build the provider interface first**, with Stripe Connect as provider 1. It's the fastest route to a working Pay now, Tap to Pay and Invoicing, and needs no bank negotiation.
2. **Add account-to-account payments early** (PayTo or PayID through a supporting provider). Present them as the default "Pay from your bank" option, with cards as the alternative.
3. **Add a "council's own bank" adapter** (PayWay or Fat Zebra gateway-only) for councils whose tender requires their existing banking.
4. **Get quotes at combined volume** from Stripe (custom pricing), Windcave, Fat Zebra and Adyen. The two councils researched below alone process about A$62M a year.

## 5. Routes to "no cost to council"

| Route | Cost to council | Status |
|---|---|---|
| **Account-to-account as the default** (PayTo or PayID) | Cents to a few dollars per payment, capped; much lower than cards | Allowed; needs provider quotes |
| **A flat fee charged however the payer pays** | About $0 | **Legal advice needed** after the surcharge ban |
| **The council pays card fees at negotiated rates** | About 1–2% of card payments | Allowed; usual practice; costs fell after October 2026 |
| **CivicMAPS absorbs card fees** | $0 to council; about A$1M+ a year to CivicMAPS for CoM and CoPP alone | Not sustainable without other revenue |
| **A card-only surcharge on the payer** (the old Orikan-style model) | $0 to council | **Banned since 1/10/2026** for eftpos, Mastercard and Visa |

## 6. Projected costs: City of Melbourne and City of Port Phillip

**Published inputs:**
- **City of Melbourne:** parking fine income A$39M in the 2026–27 draft budget ([ABC](https://www.facebook.com/abcmelbourne/posts/the-city-of-melbourne-has-released-its-draft-budget-for-the-2026-27-financial-ye/1478832937250311/)) and A$40.2M in 2025–26 ([ABC](https://www.abc.net.au/news/2025-05-13/melbourne-city-council-budget-safety-nick-reece/105287232)). Fines A$104–A$209 in 2026–27 ([CoM](https://www.melbourne.vic.gov.au/parking-fines)). About 286,000 notices in 2018–19 ([Ombudsman](https://www.ombudsman.vic.gov.au/our-impact/investigation-reports/investigation-into-review-of-parking-fines-by-the-city-of-melbourne/)).
- **City of Port Phillip:** parking fine income A$23.1M in the A$317.4M budget voted on in June 2026 ([TWiSK](https://gdaystkilda.com.au/council-budget-heads-to-monday-vote/)). Fines A$105 (701, 702) and A$125 (728) from this repo. Paid today online through Orikan (Visa, Mastercard), by phone, at the post office or by cheque ([CoPP](https://www.portphillip.vic.gov.au/council-services/parking-in-port-phillip/parking-fines/payment-and-payment-plans)).

**Assumptions:** an average fine of A$130 (Melbourne) and A$115 (Port Phillip); 85% paid online, 5% by Tap to Pay, 10% by invoice; 3% international cards; Stripe list prices excluding GST. The ranges are 80% to 100% of fine income paid by card.

| Stripe card fees, list price | Paid fines per week | Week | Month | Quarter | Year |
|---|---|---|---|---|---|
| City of Melbourne | 4,600–5,800 | A$11.8k–14.8k | A$51k–64k | A$154k–192k | A$616k–770k |
| City of Port Phillip | 3,100–3,900 | A$7.1k–8.9k | A$31k–39k | A$93k–116k | A$370k–463k |

That's about 2% of fine income. Treat it as a **ceiling**: custom pricing, the lower interchange caps and moving payers to account-to-account all bring it down. Example: if 40% of payments moved to account-to-account at a A$1–A$3 cap, card fees on that share drop by roughly two-thirds or more.

The budget figures may include some non-parking fines, and the average fines are estimates. Ask the councils' payments teams for notice counts, the share paid by card and their current provider costs.

## 7. Delivery order

1. **Provider interface and payment record:** a migration adding the payment table in each branch schema, plus the council's provider and settings in the control schema.
2. **Stripe Connect provider:** council onboarding, Pay now through Checkout, and webhooks. See the Stripe plan, sections C to G.
3. **Account-to-account option** through the chosen provider.
4. **Tap to Pay on Android** for officers: the Capacitor plugin wrapping Stripe's native Terminal SDK.
5. **Council's own bank adapter:** PayWay or Fat Zebra gateway-only, when the first tender needs it.
6. **Reconciliation exports** for council finance teams, for every provider.

## 8. Naming

The brand pattern is **CivicMAPS** plus products with a `-MAPS` suffix (EnforcementMAPS, CommandMAPS). PlateWatch is a standalone name, and its naming is still open (OQ26-2).

| Name | Notes |
|---|---|
| **PayMAPS** | Fits the `-MAPS` pattern directly; short; no existing payments product found (Firecrawl search, 17/12/2026). **Recommended.** |
| **CivicMAPS Pay** | Plain and descriptive; works as the endorsed form ("PayMAPS, part of CivicMAPS") |
| **SettleMAPS** | Emphasises settlement and reconciliation to councils; less obvious to the public |
| **RevenueMAPS** | Suits a council-finance and reporting audience; wrong tone for people paying fines |
| **ClearMAPS** | "Clear your fine"; friendly for the public portal; less specific |
| ~~CivicPay~~ | **Already used** by Springbrook's US government payment product; avoid |

Before choosing, run IP Australia trademark and domain checks on the shortlisted names.

## 9. Open questions

1. **What Orikan charges payers now** that card surcharges are banned, and who processes Orikan's payments (not public; it will be in Port Phillip's contract or tender documents).
2. **Legal advice** on a flat fee charged however someone pays.
3. **Quotes at combined volume:** Stripe, Windcave, Fat Zebra, Adyen and Westpac PayWay.
4. **Which providers support PayTo or PayID** for collecting fines, at what fee, and with settlement straight to the council.
5. **Council data:** notice counts, the share paid by card versus other channels, and current provider costs (Melbourne, Port Phillip).
6. **Name:** PayMAPS, or one of the alternatives.
