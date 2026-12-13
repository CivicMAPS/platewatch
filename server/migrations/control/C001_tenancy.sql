-- WS4 S1a: the shared control schema (docs/plans/WS4-S1-plan.md §3; D19, D20).
-- Runs in the control schema (platewatch_control): every connection that runs it has its
-- search_path fixed there. Accounts, grants, sessions and the shared audit log follow in S1b.

-- A council is one tenant. Tenant ID and council ID are kept apart although one-to-one today.
create table if not exists councils (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null unique default gen_random_uuid(),
  code        text not null unique check (code ~ '^[a-z][a-z0-9-]{1,15}$'),  -- 'com', 'copp': named in I-N statements
  name        text not null,
  time_zone   text not null default 'Australia/Melbourne',
  created_at  timestamptz not null default now()
);

-- A branch belongs to one council: 'parking' in two councils is two branches.
create table if not exists branches (
  id          uuid primary key default gen_random_uuid(),
  council_id  uuid not null references councils (id),
  key         text not null check (key ~ '^[a-z][a-z0-9-]{1,31}$'),
  name        text not null,
  created_at  timestamptz not null default now(),
  unique (council_id, key),
  unique (id, council_id)
);

-- Teams are labels for supervision, scheduling and dispatch only: they own no data and grant no access.
create table if not exists teams (
  id          uuid primary key default gen_random_uuid(),
  branch_id   uuid not null references branches (id),
  name        text not null,
  unique (branch_id, name)
);

-- One context per council branch; its data lives in its own schema, platewatch_<id without hyphens>.
create table if not exists contexts (
  id           uuid primary key,
  council_id   uuid not null,
  branch_id    uuid not null unique,
  schema_name  text not null unique check (schema_name ~ '^platewatch_[0-9a-f]{32}$'),
  status       text not null default 'active' check (status in ('active', 'suspended')),
  -- The context that requests without a session reach (1.6.0 handsets, the console's roster pick:
  -- D25, D31). At most one.
  legacy       boolean not null default false,
  -- What the data move did, for its rollback and the record (D26).
  move_record  jsonb,
  created_at   timestamptz not null default now(),
  foreign key (branch_id, council_id) references branches (id, council_id),
  check (schema_name = 'platewatch_' || replace(id::text, '-', ''))
);
create unique index if not exists contexts_one_legacy on contexts (legacy) where legacy;
