-- WS4 S1c (D38): alerts get random UUIDs, so the database, not the alert ID, stops duplicate alarms.
-- One soft Code 1 per hit, ever: a retry, the watchdog and the handset converge on it and never
-- repeat the amber alarm. One OPEN Code 1 per hit: the officer's CODE 1 and a console escalation
-- converge while it is open, and a CODE 1 pressed after it closed is a new alarm, still linked to
-- its hit. Index change only; every existing row already meets both rules (one per hit and kind).
drop index if exists alerts_hit_kind;
create unique index if not exists alerts_hit_soft_code1 on alerts (hit_id)
  where hit_id is not null and kind = 'soft_code1';
create unique index if not exists alerts_hit_open_code1 on alerts (hit_id)
  where hit_id is not null and kind = 'code1' and status in ('active', 'radio_requested', 'acknowledged');
