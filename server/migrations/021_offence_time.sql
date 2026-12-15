-- Owner, 15/12/2026: time from, offence time, time to and issued are four different times
-- (docs/INFRINGEMENT-TIMES.md). Offence time gets its own column. Rows issued before this have
-- none (their record JSON has no offenceAt). Time to stays nullable: it applies to 701 only.
alter table infringements add column if not exists offence_at timestamptz;
