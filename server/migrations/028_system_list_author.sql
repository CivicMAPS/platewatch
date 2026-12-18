-- Owner 18/12/2026: a system list's author is "system", not the officer whose handset pushed it or the
-- staff member who published it from the console (server/lists.ts SYSTEM_AUTHOR). Relabels the lists
-- already held. Data only: the author is not part of what handsets sync, so no change number moves.
update lists set updated_by = 'system' where source = 'system' and updated_by is distinct from 'system';
