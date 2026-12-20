-- Rollback for 0012. Drops the notification inbox and delivery log. Identity,
-- stock, orders and every other business table are untouched.
begin;
drop table if exists business.notification_logs;
drop table if exists business.notifications;
drop type if exists business.notification_status;
drop type if exists business.notification_channel;
commit;
