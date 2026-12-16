-- Review 95a76e4 (16/12/2026).
-- R06: the officer who captured a scan (scans.officer_number) is kept apart from the officer whose
-- handset uploaded it. Rows from before this migration have no uploader recorded.
alter table scans add column if not exists uploaded_by text;

-- R07: each infringement's class, fixed when it is issued: 'test' (signed as a test notice),
-- 'operational' (issued on a live server), or 'unknown' (an unsigned notice on a test server, and
-- every notice from before this migration that is not signed as a test). Only the class of the
-- server's mode reaches posting, payment simulation and statistics; 'unknown' never does.
alter table infringements add column if not exists case_class text not null default 'unknown';
alter table infringements drop constraint if exists infringements_case_class_check;
alter table infringements add constraint infringements_case_class_check check (case_class in ('operational', 'test', 'unknown'));
update infringements set case_class = 'test' where record->>'test' = 'true' and case_class = 'unknown';
