-- PR #30 review: a council inventory publication is add-only. It must not bring back a kerb a
-- manager deleted, even when the deleted list had another ID. Deleting a list clears its body,
-- so its extent identity (the release's externalId) is kept in its own column.
alter table lists add column if not exists external_id text;
update lists set external_id = body->>'externalId' where external_id is null and body ? 'externalId';
create index if not exists lists_external on lists (external_id) where external_id is not null;
