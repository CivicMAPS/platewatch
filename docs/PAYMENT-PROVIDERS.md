# Payments: officer payment lookup and public notice payments

Owner direction, 16 December 2026:

- Officers check payment with **EasyPark**, **PayStay** and the council's own pay system (name to be
  confirmed) as part of the plate lookup on the first scan.
- **Stripe Connect** is approved for paying infringement notices online.
- The customer sees only the photos attached to the notice and a copy of the notice. Extra photos,
  notes and the like are never in the customer pack. They are provided only if the customer elects to
  have the matter heard in court.

## 1. Officer payment lookup (first scan)

### What the handset does (unchanged)

On a scan in a paid space, the handset calls `GET /api/payments/lookup` with the plate and the
capture time. The server asks every configured provider for the plate's sessions over the last 24
hours. The handset then picks the session that applies at the capture snapshot (area, segment and
side). The result is recorded on the scan, and the 701/702 split is derived from it.

### Live providers

`PLATEWATCH_PAYMENT_PROVIDER=live` turns on the gateways listed in `PLATEWATCH_PAYMENT_PROVIDERS`:

```json
[
  { "source": "easypark", "url": "https://gateway.example.gov.au/easypark/sessions", "tokenEnv": "PW_EASYPARK_TOKEN" },
  { "source": "paystay",  "url": "https://gateway.example.gov.au/paystay/sessions",  "tokenEnv": "PW_PAYSTAY_TOKEN", "timeoutMs": 3000 },
  { "source": "council",  "url": "https://pay.council.example/api/enforcement/sessions", "tokenEnv": "PW_COUNCIL_PAY_TOKEN" }
]
```

- `source` is one of `easypark`, `paystay` or `council`, each at most once.
- `url` must be https.
- The bearer token is read from the environment variable named by `tokenEnv`. It comes from Secrets
  Manager and is never written in the JSON or the repository.
- `timeoutMs` defaults to 4000.

**Every provider must answer.** If any provider times out, is unreachable, answers with an error
status or sends a malformed body, the whole lookup fails with `503 payment_offline` ("PAYMENT API
OFFLINE"). The handset then shows the existing offline path. A partial answer could hide a real
session and lead to a wrongful 702, so it is never used.

Sessions from the council's own system are recorded with source `other`. The hand-off contract fixes
the source list (`easypark | paystay | meter | ticket | other`), and the CivicMAPS host verifies it. A
named council source needs contract revision 1.3, agreed with the host.

### Gateway contract

PlateWatch calls each gateway the same way, so an adapter, whether the provider's own or a thin
council service, only has to answer this:

```
GET <url>?plate=ABC123&at=<epoch ms>&since=<epoch ms>
Authorization: Bearer <token>
Accept: application/json

200 { "sessions": [
  { "sourceRef": "7514", "paidFrom": "2026-12-16T09:00:00+11:00", "paidTo": "2026-12-16T11:00:00+11:00",
    "parkingAreaId": "MEL-7514", "segmentId": "seg-123", "side": "south" }
] }
```

- `paidFrom` and `paidTo` are ISO 8601 or epoch milliseconds, with `paidTo ≥ paidFrom`.
- `sourceRef` is the zone, meter or area code the motorist paid for. `parkingAreaId`, `segmentId` and
  `side` are optional, but the handset can only apply a session to the scanned bay when one of them
  matches the list.
- An empty `sessions` array means "no session". Any other shape counts as unavailable.

### Partner access (research, 16 December 2026)

Neither EasyPark nor PayStay publishes a self-serve enforcement API. Councils and their enforcement
contractors get plate-validity checks under a partner or operator agreement. Enforcement handhelds
already query plate validity this way. That is how a motorist who paid by app is recognised by an
officer.

| Provider | Route to access | Notes |
|---|---|---|
| EasyPark (incl. ParkMobile) | Operator/partner agreement: easypark.com "Cities and operators" page; partners@easypark.net | Enforcement validation is offered to operators. The ParkMobile partner API is documented only to partners. |
| PayStay | Through the council's PayStay contract (PayStay is operated by Orikan/Duncan Solutions); the council asks its PayStay account manager for enforcement API access | Councils using PayStay already enforce through it; the same validity check is what PlateWatch needs. |
| Council pay system | The council's vendor | Name to be confirmed. The vendor or the council can put the gateway contract above in front of it. |

**Actions for the council:** request enforcement API credentials from both providers under the
existing parking contracts, and confirm the name and vendor of its own pay system. PlateWatch needs
from each provider: a base URL, a credential, the plate format they expect, and a test plate.

Sources:
- https://www.easypark.com/en-ch/cities-and-operators
- https://supergood.ai/api-report-card/parkmobile
- https://jentic.com/apis/parkmobile.io/parkmobile
- https://help.wilsonparking.com.au/hc/en-au/articles/4413526197133-How-will-the-Parking-Enforcement-officer-know-I-have-paid-with-the-app
- https://www.northsydney.nsw.gov.au/parking-meters/paying-parking-meters/4
- https://discover.data.vic.gov.au/dataset/d724e35f-098e-4491-ae41-1ea95990b011

## 2. Public notice look-up and online payment

`PLATEWATCH_PUBLIC_LOOKUP=on` serves the look-up page at `/notices/?council=<code>` and its API under
`/api/public/<council>/notices/<number>/…`.

### What the customer sees (the customer pack)

- **The photos attached to the notice at issue.** These are the scan evidence and the photos taken in
  the issue wizard, less any the officer removed by amendment.
- **Not in the pack:**
  - photos added after the issue;
  - the photo of the affixed notice;
  - the payment-ticket photo;
  - officer notes;
  - the internal 701/702 variant;
  - the evidence override;
  - the officer's location trail.

  All of these remain in the evidence package, produced from the console for a court hearing.
- **A copy of the notice**, rebuilt from the signed issue record (the text the printer received).
- **Where:** street, cross streets, side and suburb, plus a map tile centred on the offence point,
  rounded to about 1 m.
- Status, amount, due date, and any open review.

### Finding a notice

- The 20-digit number and the registration must **both** match, inside the council in the address.
- A wrong registration, an unknown number and a notice of another council all get the same answer.
- Only issued, void-requested and paid notices can be found.
- Limits: 30 attempts per address per 15 minutes, and 10 wrong registrations per number per hour.
- Photo links are signed and expire after 15 minutes. They are checked against the pack as it stands
  when the photo is fetched, so a photo removed since then is not served.

### Pay now (Stripe Connect)

- Stripe Connect **direct charges** on the council's connected account (`Stripe-Account` header). The
  council is the merchant of record. No application fee and no surcharge.
- **Hosted Checkout** only, so card data never reaches PlateWatch (PCI SAQ-A).
- The amount comes from the signed issue record, never from the browser.
- A notice can be paid while it is issued and before its due date (council time). It can also be paid
  while a review is open.
- **The webhook is the only way to mark a notice paid:**
  - Endpoint: `POST /api/payments/stripe/webhook`.
  - The signature is checked against `STRIPE_WEBHOOK_SECRET` with 5 minutes' tolerance. The event's
    connected account must be the council's.
  - `checkout.session.completed` (payment_status `paid`) and `checkout.session.async_payment_succeeded`
    mark the notice paid. They record a `payment_recorded` event by "Stripe (online)".
  - `checkout.session.expired` and `checkout.session.async_payment_failed` close the attempt.
  - Replays are answered from the stored row.
  - A payment whose amount, currency or mode does not match is kept as **Refund required** with a
    note, and so is a payment for a notice that was voided or paid meanwhile. The notice is not
    changed. Staff refund it in the Stripe dashboard; the console lists these first under
    Operational › Online payments.

Configure the Stripe webhook on the **platform** account with "Listen to events on Connected accounts".

| Variable | Meaning |
|---|---|
| `STRIPE_SECRET_KEY` | Platform secret key. `sk_test_…` is accepted. `sk_live_…` also needs `PLATEWATCH_STRIPE_LIVE=approved` |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` of the webhook endpoint |
| `PLATEWATCH_STRIPE_ACCOUNTS` | `{"com": "acct_…"}`: the connected account per council code |
| `PLATEWATCH_PUBLIC_URL` | Base address for the Stripe return links, e.g. `https://platewatch.example.gov.au` |
| `PLATEWATCH_STRIPE_LIVE` | `approved` only after the production gates: council merchant account and KYC, PCI and security review, finance and legal sign-off |

Without Stripe settings, the look-up and review still work; Pay now says to contact the council.

### Request a review

- The customer gives the grounds, an explanation, a name and an email, and optionally a phone number.
- The request gets a reference (`RR-YYYY-NNNNNN`). The notice shows "Under review" to the customer.
- Only one review can be open per notice.
- Staff see requests under Operational › Review requests and on the notice. A team supervisor or the
  compliance lead closes a request with an outcome; this is recorded on the notice.
- Emailing the decision to the customer is not automated yet (it needs the email service).
