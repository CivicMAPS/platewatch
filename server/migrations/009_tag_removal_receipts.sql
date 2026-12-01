-- Receipt order is independent of the officer's original removal timestamp.
create table plate_tag_removal_receipts (
  receipt_id bigint generated always as identity primary key,
  key text not null,
  removed_at timestamptz not null
);

insert into plate_tag_removal_receipts (key, removed_at)
select key, removed_at from plate_tags where removed_at is not null order by updated_at, key;
