-- Pay-your-fine portal (owner 17/12/2026; docs/plans/CIVICMAPS-PAY-PLAN.md). Runs in each branch
-- context's schema, so each branch has its own portal link, its own switch and its own payments.

-- Which payment routes this branch offers (the provider switch). One row; providers is
-- { "<kind>": { "enabled": bool, ...that provider's settings } }. Nothing is on until a compliance
-- lead switches it on.
create table if not exists pay_settings (
  id          boolean primary key default true check (id),
  providers   jsonb not null default '{}'::jsonb,
  updated_by  text,
  updated_at  timestamptz not null default now()
);

-- One row per payment a payer starts. A notice is marked paid only when a payment is confirmed: by
-- the provider's own event, or, for a PayID paid into the council's account, by council staff
-- matching it to the bank statement. What the payer says ("I have paid") never marks it paid.
create table if not exists payments (
  id            uuid primary key,
  number        text not null references infringements (number),
  provider      text not null check (provider in ('payid', 'payto', 'test')),
  amount_cents  integer not null check (amount_cents > 0),
  reference     text not null,
  status        text not null check (status in ('awaiting_payment', 'reported', 'confirmed', 'cancelled')),
  -- What the payer was shown (PayID, payee name, reference, amount): kept as shown.
  instructions  jsonb not null,
  created_at    timestamptz not null default now(),
  reported_at   timestamptz,
  confirmed_at  timestamptz,
  confirmed_by  text,
  -- The bank's or provider's transaction reference, from the confirmation.
  provider_ref  text,
  confirmation  jsonb,
  cancelled_at  timestamptz,
  cancelled_by  text
);
create unique index if not exists payments_one_open on payments (number, provider) where status in ('awaiting_payment', 'reported');
create unique index if not exists payments_one_confirmed on payments (number) where status = 'confirmed';
create index if not exists payments_status on payments (status, created_at desc);
