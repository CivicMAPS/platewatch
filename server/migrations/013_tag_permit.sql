-- Owner direction 09/12/2026: officers add disability and PX2 permits (interstate permits the council's
-- data does not hold) to the permit list by plate. A tag keeps the permit's number, issuing state and
-- expiry as entered, and whether it was added by hand; null for tags left by a dismissal.
alter table plate_tags add column if not exists tag_permit jsonb;
alter table plate_tags add column if not exists tag_source text;
