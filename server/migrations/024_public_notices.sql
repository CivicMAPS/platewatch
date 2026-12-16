-- Public notice look-up, review requests and online payment (owner 16/12/2026). The customer sees
-- the notice copy and the photos attached to the notice at issue only (server/publicNotices.ts).

-- One row per online payment attempt (Stripe Connect Checkout Session on the council's own account).
-- Only a verified provider event marks a row paid; the browser's return is never trusted.
create table if not exists notice_payments (
  id            uuid primary key,
  number        text not null references infringements (number),
  provider      text not null check (provider in ('stripe')),
  account       text not null,
  session_id    text not null unique,
  amount_cents  integer not null check (amount_cents > 0),
  currency      text not null default 'aud',
  livemode      boolean not null default false,
  status        text not null default 'created' check (status in ('created', 'paid', 'expired', 'refund_required')),
  -- The provider event that settled it (idempotent: a replay finds it here).
  event_id      text unique,
  -- Why a paid row could not mark the notice paid (e.g. voided meanwhile): for finance to refund.
  problem       text,
  created_at    timestamptz not null default now(),
  settled_at    timestamptz
);
create index if not exists notice_payments_number on notice_payments (number, created_at desc);

-- Internal review requests made by the customer from the look-up page.
create table if not exists review_requests (
  id           uuid primary key,
  reference    text not null unique,
  number       text not null references infringements (number),
  grounds      text not null,
  explanation  text not null,
  name         text not null,
  email        text not null,
  phone        text,
  status       text not null default 'submitted' check (status in ('submitted', 'closed')),
  created_at   timestamptz not null default now(),
  closed_at    timestamptz,
  closed_by    text,
  outcome      text
);
-- One open review per notice.
create unique index if not exists review_requests_open on review_requests (number) where status = 'submitted';
create sequence if not exists review_reference_seq;
