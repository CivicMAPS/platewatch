-- Test payment provider (WF-S30 rev B, OQ30-11): each payment carries the road segment and side its
-- parking area is linked to, so the handset can tell a payment here from one elsewhere.
alter table paid_sessions add column if not exists segment_id text;
alter table paid_sessions add column if not exists side text;
