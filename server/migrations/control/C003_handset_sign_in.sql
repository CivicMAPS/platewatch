-- D51: handset sign-in. A handset belongs to one officer: the first account to sign in with its
-- device key claims it, anyone else is refused (and audited) until a compliance lead reassigns it.
-- A 6-digit PIN, set by the officer, unlocks a live session after 15 minutes idle; five wrong
-- PINs end the session and the officer signs in with email and password again. Only the scrypt
-- hash of the PIN is kept. Runs in the control schema.

alter table accounts add column if not exists pin_hash text;
alter table accounts add column if not exists pin_set_at timestamptz;
alter table accounts add column if not exists pin_failures integer not null default 0;

create table if not exists device_assignments (
  device_key_id  text primary key check (length(device_key_id) between 1 and 64),
  account_id     uuid not null references accounts (id),
  council_id     uuid not null references councils (id),
  assigned_at    timestamptz not null default now(),
  assigned_by    text not null
);
create index if not exists device_assignments_account on device_assignments (account_id);
