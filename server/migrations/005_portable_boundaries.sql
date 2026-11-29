alter table scans add column thumb_key text;
alter table evidence add column storage_key text;
alter table evidence alter column bytes drop not null;
alter table evidence add constraint evidence_has_content check (bytes is not null or storage_key is not null);
alter table devices add column auth_subject text;
alter table paid_sessions add column parking_area_id text;
alter table paid_sessions add column if not exists segment_id text;
alter table paid_sessions add column if not exists side text;
