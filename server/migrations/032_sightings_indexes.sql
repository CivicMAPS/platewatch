-- WS2 (owner, 18/12/2026 and 20/12/2026): Sightings is paged and filtered on the server.
-- Indexes for each filter, so the first page stays fast on a large scans table. Additive only:
-- the 1.7.0 image runs on a schema with them.
create index if not exists scans_captured_id on scans (captured_at desc, id desc);
create index if not exists scans_officer_captured on scans (officer_number, captured_at desc);
create index if not exists scans_list_captured on scans (list_id, captured_at desc);
create index if not exists scans_outcome_captured on scans (outcome, captured_at desc);
create index if not exists infringements_scan on infringements (scan_id);
create index if not exists lists_patrol_zone on lists ((body->>'patrolZone')) where body is not null;
create index if not exists lists_rpa on lists ((body->>'rpa')) where body is not null;
