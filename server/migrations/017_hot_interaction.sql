-- Hot-list answers (owner 12/12/2026): a hot-list hit can be cautionary, so the officer's dynamic
-- risk assessment decides. Dismiss keeps sending `safe_clear` (logged quietly with time and
-- location); Confirmed sends the new `interaction`. Code 1 is unchanged.
alter table hot_hits drop constraint if exists hot_hits_response_check;
alter table hot_hits add constraint hot_hits_response_check
  check (response in ('safe_clear', 'code1', 'interaction'));
