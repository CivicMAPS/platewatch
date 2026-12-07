-- WS5 (owner, 2026-12-07): lists live in PostgreSQL, not only on each handset.
-- Development: every list syncs both ways between all handsets (last edit wins per list).
-- EnforcementMAPS (PLATEWATCH_LIST_MODE=enforcementmaps): system lists (hot, allow, timed, permit
-- zone) are published from the console and pulled by every handset; each officer's own lists are
-- kept per officer, so they are preserved and can be reused on any handset.
create sequence if not exists list_change_no;
create table if not exists lists (
  id            text primary key,
  type          text not null,
  source        text not null,               -- system | officer
  owner_officer text,                        -- officer lists: the officer who made it
  body          jsonb,                       -- the whole PlateList; null once deleted
  updated_at    timestamptz not null,        -- the list's own updatedAt (last edit wins)
  deleted_at    timestamptz,
  updated_by    text,                        -- officer 4471 / Sgt Lee (S1)
  change_no     bigint not null
);
create index if not exists lists_change on lists (change_no);
create index if not exists lists_owner on lists (owner_officer) where owner_officer is not null;

-- Tags shared across handsets: every change gets a change number handsets pull from.
create sequence if not exists plate_tag_change_no;
alter table plate_tags add column if not exists change_no bigint;
update plate_tags set change_no = nextval('plate_tag_change_no') where change_no is null;
create or replace function plate_tags_change_no() returns trigger language plpgsql as $$
begin
  new.change_no := nextval('plate_tag_change_no');
  return new;
end $$;
drop trigger if exists plate_tags_change_no on plate_tags;
create trigger plate_tags_change_no before insert or update on plate_tags
  for each row execute function plate_tags_change_no();
create index if not exists plate_tags_change on plate_tags (change_no);
