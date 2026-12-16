-- Review 95a76e4 (16/12/2026).
-- R06: the officer who captured a scan (scans.officer_number) is kept apart from the officer whose
-- handset uploaded it. officer_source says where officer_number came from: 'capture' (the handset
-- recorded it at the shutter) or 'upload' (an older handset: the officer when it was sent). Rows
-- from before this migration have neither.
alter table scans add column if not exists uploaded_by text;
alter table scans add column if not exists officer_source text;

-- R07: each infringement's class, fixed when it is issued: 'test' (signed as a test notice),
-- 'operational' (issued on a live server) or 'unknown' (an unsigned notice on a test server). Only the
-- class of the server's mode reaches posting, payment simulation and statistics; 'unknown' never does.
-- Notices from before this migration that are not signed as a test are 'legacy' until the server
-- first starts (server/db.ts classifyLegacyNotices), once: operational when live; a test server leaves them 'legacy'.
alter table infringements add column if not exists case_class text not null default 'legacy';
alter table infringements alter column case_class set default 'unknown';
alter table infringements drop constraint if exists infringements_case_class_check;
alter table infringements add constraint infringements_case_class_check check (case_class in ('operational', 'test', 'unknown', 'legacy'));
update infringements set case_class = 'test' where record->>'test' = 'true' and case_class = 'legacy';
