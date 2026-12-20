-- =============================================================================
-- 0012 — Notifications: in-app inbox and delivery log
-- =============================================================================
-- WHY THIS IS PART OF THE MIGRATION (and not "just messaging")
--   Low-stock alerting (`lib/inventory/alerts.ts`) needs three things to be
--   truthful on Neon: the stock data, the recipient list, and the record that an
--   alert was already sent. The first two live in Neon already; the third is
--   `notifications`. While that row lives in Supabase, a Neon stock movement and
--   its alert can disagree, and the dedupe window (`is_read = false` within a
--   cooldown) reads a different database than the one that triggered it.
--
-- COLUMN-FOR-COLUMN PARITY
--   `business.notifications` and `business.notification_logs` keep the Supabase
--   names, types and nullability so the copy is a copy. The FKs point at
--   `identity.accounts` (the Neon projection of a Supabase user), never at the
--   auth schema.
--
-- DELIBERATE DIFFERENCES
--   * `recipient_id` is a plain UUID with a FK to `identity.accounts`; a
--     notification for a deleted account is removed, exactly like the source's
--     `on delete cascade`.
--   * `payload` stays `jsonb` but must never carry a token, OTP, card number or
--     password — the application redacts before write (repositories/notifications).
-- =============================================================================

begin;

do $$ begin
  create type business.notification_channel as enum ('whatsapp', 'sms', 'push', 'in_app');
exception when duplicate_object then null; end $$;

do $$ begin
  create type business.notification_status as enum ('queued', 'sent', 'delivered', 'failed');
exception when duplicate_object then null; end $$;

create table if not exists business.notifications (
  id           uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references identity.accounts (user_id) on delete cascade,
  title        text not null,
  body         text not null,
  link_url     text,
  is_read      boolean not null default false,
  created_at   timestamptz not null default now(),
  constraint notifications_title_not_blank check (length(btrim(title)) > 0),
  constraint notifications_body_not_blank check (length(btrim(body)) > 0)
);

-- The inbox query is "unread, newest first" per recipient, and the low-stock
-- dedupe is "unread by link_url since …" — both are covered here.
create index if not exists notifications_recipient_unread_idx
  on business.notifications (recipient_id, created_at desc) where not is_read;
create index if not exists notifications_link_url_idx
  on business.notifications (link_url) where not is_read;

create table if not exists business.notification_logs (
  id                  uuid primary key default gen_random_uuid(),
  recipient_id        uuid references identity.accounts (user_id) on delete set null,
  channel             business.notification_channel not null,
  status              business.notification_status not null default 'queued',
  provider_message_id text,
  payload             jsonb,
  error               text,
  created_at          timestamptz not null default now()
);

create index if not exists notification_logs_created_idx
  on business.notification_logs (created_at desc);
create index if not exists notification_logs_recipient_idx
  on business.notification_logs (recipient_id, created_at desc);

comment on table business.notifications is
  'In-app notifications. Business data: read by the inbox UI and by low-stock alert dedupe.';
comment on table business.notification_logs is
  'Outbound delivery attempts (whatsapp/sms/push/in_app). Never stores a provider secret.';

commit;
