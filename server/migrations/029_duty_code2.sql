-- D52: Code 2 sign-on. A duty session is Code 2 (on duty, available) or Code 26 (on duty,
-- unavailable: still alerted for Code 1 and the hot list, not given service requests). Each
-- session records how it was signed on and off: from the officer's handset, by the person
-- themselves in the console, or for them by radio (dispatch or a supervisor), with an optional note.
alter table duty_sessions add column if not exists availability text not null default 'available'
  check (availability in ('available', 'unavailable'));
alter table duty_sessions add column if not exists availability_since timestamptz not null default now();
alter table duty_sessions add column if not exists availability_note text check (length(availability_note) <= 200);
alter table duty_sessions add column if not exists availability_by text;
alter table duty_sessions add column if not exists sign_on_source text not null default 'handset'
  check (sign_on_source in ('handset', 'console', 'radio'));
alter table duty_sessions add column if not exists sign_on_note text check (length(sign_on_note) <= 200);
alter table duty_sessions add column if not exists sign_off_source text
  check (sign_off_source in ('handset', 'console', 'radio', 'session'));
alter table duty_sessions add column if not exists sign_off_note text check (length(sign_off_note) <= 200);
