-- WS4 S1b: accounts, grants, sessions and the shared audit log (WS4-S1-plan.md §3–4; D13, D18,
-- D23, D25, D31–D33, D35, D36). Runs in the control schema.

-- One person, one account, in one council. The badge number is the officer number on the handset.
create table if not exists accounts (
  id                     uuid primary key default gen_random_uuid(),
  council_id             uuid not null references councils (id),
  email                  text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+$'),
  badge_number           text check (badge_number ~ '^\d{1,12}$'),
  name                   text not null check (length(name) between 1 and 120),
  role                   text not null check (role in ('OFFICER', 'SUPERVISOR', 'DISPATCHER')),
  role_tier              text check (role_tier in ('TEAM_SUPERVISOR', 'COMPLIANCE_LEAD')),
  team                   text,
  password_hash          text not null,
  must_change_password   boolean not null default false,
  last_email_sign_in_at  timestamptz,
  active                 boolean not null default true,
  created_at             timestamptz not null default now(),
  created_by             text not null,
  disabled_at            timestamptz,
  disabled_by            text,
  unique (email),
  unique (council_id, badge_number),
  check ((role = 'SUPERVISOR') = (role_tier is not null))
);

-- Which contexts an account may work in. A grant never crosses councils (checked on insert).
create table if not exists context_grants (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references accounts (id),
  context_id  uuid not null references contexts (id),
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz,
  granted_by  text not null,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz,
  revoked_by  text
);
create index if not exists context_grants_account on context_grants (account_id);
create unique index if not exists context_grants_one_open on context_grants (account_id, context_id) where revoked_at is null;

-- Sign-in sessions. Only the SHA-256 of the token is kept. 14 hours at most, ended by duty
-- sign-off, sign-out, a password change or the account being disabled (D32).
create table if not exists sessions (
  token_hash     text primary key,
  account_id     uuid not null references accounts (id),
  device_key_id  text,
  method         text not null check (method in ('email', 'badge')),
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  ended_at       timestamptz,
  ended_reason   text
);
create index if not exists sessions_account on sessions (account_id) where ended_at is null;

-- Sign-ins, refusals, account and grant changes, context refusals.
create table if not exists audit_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  council_id  uuid,
  account_id  uuid,
  actor       text not null,
  action      text not null,
  entity      text not null default '',
  entity_id   text not null default '',
  data        jsonb
);
create index if not exists audit_log_at on audit_log (at);

-- Requests on the legacy paths, counted (D25, D31, D36): a 1.6.0 handset naming its officer with
-- X-Officer-Number, or the console's roster pick (X-Staff-Id). One row per subject, route and
-- officer number, until the sunset (Q15).
create table if not exists legacy_uses (
  kind            text not null check (kind in ('device', 'console')),
  subject         text not null,
  context_id      uuid not null,
  route           text not null,
  officer_number  text not null default '',
  first_at        timestamptz not null default now(),
  last_at         timestamptz not null default now(),
  uses            bigint not null default 1,
  primary key (kind, subject, context_id, route, officer_number)
);
