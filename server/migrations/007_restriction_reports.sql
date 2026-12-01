-- WS3 3.2 (OQ26-14): missing-restrictions reports from placeholder segments, for CommandMAPS.
create table restriction_reports (
  id text primary key,
  device_key_id text,
  officer_number text,
  list_id text not null,
  display_id text,
  road_segment_id text,
  street text not null,
  from_street text not null,
  to_street text not null,
  suburb text,
  listed_side text not null,
  side text not null,
  note text,
  lat double precision,
  lng double precision,
  accuracy_m double precision,
  photo_sha256 text not null,
  photo_bytes bytea,
  photo_key text,
  reported_at timestamptz not null,
  received_at timestamptz not null default now(),
  status text not null default 'open'
);
create index restriction_reports_received on restriction_reports (received_at desc);
