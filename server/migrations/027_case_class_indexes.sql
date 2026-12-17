-- Review round 16: every console poll and public look-up checks for unclassed notices (rolling-deploy
-- notices from older instances: 'legacy' by the column default, or an undecided 'unknown'; see
-- server/db.ts classifyLegacyNotices) and for the one-time classing record. Both by index.
create index if not exists infringements_unclassed on infringements (case_class) where case_class in ('legacy', 'unknown');
create index if not exists audit_log_action on audit_log (action, id);
