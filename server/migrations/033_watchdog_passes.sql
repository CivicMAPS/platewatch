-- Review of #155 (24/12/2026): when the watchdog last completed a pass, shared by the server tasks. A
-- task whose passes are always skipped (another task holds the lock) reports that one's progress, and
-- every task still turns stale when the lock holder is stuck. One row. Additive only: the 1.7.2 image
-- runs on a schema with it.
create table if not exists watchdog_passes (
  id int primary key default 1 check (id = 1),
  completed_at timestamptz not null
);
