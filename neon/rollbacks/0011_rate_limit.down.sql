-- Rollback for 0011. Drops the limiter table and both functions. Losing limiter
-- state is harmless: the next request starts a fresh window.
begin;
drop function if exists business.prune_rate_limit_windows(interval);
drop function if exists business.consume_rate_limit(text, integer, integer);
drop table if exists business.rate_limit_windows;
commit;
