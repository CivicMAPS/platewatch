-- Owner direction 09/12/2026: photos taken or uploaded in the issue wizard. Each photo's SHA-256 is
-- in the signed issue record; the upload is accepted only when its bytes hash to that value.
create table if not exists infringement_photos (
  number       text not null references infringements (number),
  photo_id     text not null,
  sha256       text not null,
  mime         text not null,
  bytes        bytea,
  storage_key  text,
  received_at  timestamptz not null default now(),
  primary key (number, photo_id)
);
