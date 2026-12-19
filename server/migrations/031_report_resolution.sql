-- Decision 3c (owner 19/12/2026): the console's Lists > Reports page. A manager links a report to
-- the kerb list published for it, or closes it with a reason. Each report keeps its own trail in
-- audit_log (entity 'restriction_report').
alter table restriction_reports add column if not exists resolved_at timestamptz;
alter table restriction_reports add column if not exists resolved_by text;
alter table restriction_reports add column if not exists published_list_id text;
alter table restriction_reports add column if not exists close_reason text;
alter table restriction_reports add column if not exists close_note text check (length(close_note) <= 500);
alter table restriction_reports add constraint restriction_reports_status check (status in ('open', 'published', 'closed'));
