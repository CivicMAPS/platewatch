-- Owner direction 09/12/2026: how each notice was served (hand, affix, post), when and where, and,
-- for post, when the office posted it (the console's posting queue).
alter table infringements add column if not exists service jsonb;
alter table infringements add column if not exists posted_at timestamptz;
alter table infringements add column if not exists posted_by text;
