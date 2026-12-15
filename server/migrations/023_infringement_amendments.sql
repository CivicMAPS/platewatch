-- Evidence changes after the issue (owner 15/12/2026): photos added or removed (at least three stay)
-- and notes for the prosecutions and review teams. Each row is one signed amendment from the issuing
-- device, chained per infringement onto the issue statement. Nothing is deleted: a removed photo
-- keeps its bytes in infringement_photos and is only left out of the package photos and customer view.
create table if not exists infringement_amendments (
  id             uuid primary key,
  number         text not null references infringements (number),
  -- 1 for the first amendment (chained onto the issue statement), then 2, 3, ...
  seq            integer not null,
  key_id         text not null references devices (key_id),
  hash           text not null unique,
  prev_hash      text not null unique,
  kind           text not null check (kind in ('photo_added', 'photo_removed', 'note')),
  officer_number text not null,
  amended_at     timestamptz not null,
  statement      jsonb not null,
  signature      text not null,
  amendment      jsonb not null,
  -- Authentic and chained but refused on a business rule (e.g. it would leave fewer than three
  -- photos): kept so the device's later amendments still chain, and has no effect.
  refusal        text,
  received_at    timestamptz not null default now()
);
create unique index if not exists infringement_amendments_seq on infringement_amendments (number, seq);
