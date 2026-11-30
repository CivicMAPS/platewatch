-- WS3 4.3: known-vehicle tags shared across handsets; removed in CommandMAPS with a reason (audited).
create table plate_tags (
  key text primary key,
  plate text not null,
  kind text not null,
  created_at timestamptz not null,
  source_scan_id text,
  confirmed_day text,
  officer_number text,
  device_key_id text,
  removed_at timestamptz,
  removed_by text,
  removal_reason text,
  removal_note text,
  updated_at timestamptz not null default now()
);
create index plate_tags_removed on plate_tags (removed_at) where removed_at is not null;
