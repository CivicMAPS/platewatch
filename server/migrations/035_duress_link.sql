-- The Duress Alarm link (owner 1/1/2027; docs/BACKEND.md). Additive only: the older image runs on it.
-- One key for each branch. Only its SHA-256 is kept; the key itself stays on the Duress Alarm server.
create table if not exists duress_link (
  id         int primary key default 1 check (id = 1),
  key_sha256 text not null check (key_sha256 ~ '^[0-9a-f]{64}$'),
  set_at     timestamptz not null default now()
);

-- Alarms that ended in Duress Alarm before they arrived here, for a day: a delayed message must not raise one.
create table if not exists duress_ended (
  alarm_id text primary key,
  ended_at timestamptz not null default now()
);

-- A position that came over the link is shown while its Code 1 is open and deleted when it closes,
-- however it closes.
create or replace function forget_duress_position() returns trigger language plpgsql as $$
begin
  delete from alert_locations where alert_id = new.id;
  return null;
end $$;
drop trigger if exists alerts_forget_duress_position on alerts;
create trigger alerts_forget_duress_position after update of status on alerts for each row
  when (new.device_key_id = 'duress-link' and new.status not in ('active', 'radio_requested', 'acknowledged'))
  execute function forget_duress_position();
