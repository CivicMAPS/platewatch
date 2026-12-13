-- WS4 S1b: duty sign-on and sign-off (D14, D24; shaped on the CivicMAPS rebuild's duty sessions).
-- For staff with an account, duty decides who is on shift for the soft Code 1; staff without one
-- still count from the shifts roster until the legacy sunset (D35).
create table if not exists duty_sessions (
  id               uuid primary key default gen_random_uuid(),
  staff_id         text not null references staff (id),
  device_key_id    text,
  status           text not null default 'on' check (status in ('on', 'off')),
  signed_on_at     timestamptz not null default now(),
  signed_on_by     text not null,
  declared_end_at  timestamptz,
  signed_off_at    timestamptz,
  signed_off_by    text,
  check ((status = 'off') = (signed_off_at is not null))
);
create unique index if not exists duty_sessions_one_on on duty_sessions (staff_id) where status = 'on';
create index if not exists duty_sessions_staff on duty_sessions (staff_id, signed_on_at desc);
