-- Decision 3c (owner 19/12/2026): lists are published from the console. An officer reports a
-- missing list from the handset with the same report as missing restrictions (sign photo, street,
-- side), but with no list to name: kind 'missing_list', and no list id or listed side.
alter table restriction_reports alter column list_id drop not null;
alter table restriction_reports alter column listed_side drop not null;
alter table restriction_reports add column if not exists kind text not null default 'restrictions'
  check (kind in ('restrictions', 'missing_list'));
alter table restriction_reports add constraint restriction_reports_list_named
  check (kind = 'missing_list' or (list_id is not null and listed_side is not null));
