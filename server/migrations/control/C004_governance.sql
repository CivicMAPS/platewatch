-- WS2 part A2 (owner 18/12/2026 and 20/12/2026): governance and audit staff search sightings in
-- every branch of their own council, never another council. A compliance lead gives or revokes the
-- grant; both are audited. Runs in the control schema. Additive only.
create table if not exists governance_grants (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references accounts (id),
  granted_by  text not null,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz,
  revoked_by  text
);
create unique index if not exists governance_grants_one_open on governance_grants (account_id) where revoked_at is null;
