-- Owner direction 30/11/2026: a resident-permit tag applies only where its permit does (council and
-- parking area, or street). Kept for the console; null for disability and emergency tags.
alter table plate_tags add column if not exists tag_where jsonb;
