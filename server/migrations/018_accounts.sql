-- WS4 S1b: link the roster and device keys to accounts (WS4-S1-plan.md §3, §4), and give alerts
-- the version the /api/safety/* actions check (§6, S1c). Staff without an account keep working
-- on the legacy paths (D25, D31).
alter table staff add column if not exists account_id uuid unique;
alter table devices add column if not exists account_id uuid;
alter table alerts add column if not exists version integer not null default 1;
