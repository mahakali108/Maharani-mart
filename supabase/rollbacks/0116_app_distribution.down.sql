-- =============================================================================
-- 0116 rollback — manual review only.
--
-- Drops the Android distribution module: release history, upload tickets,
-- audit events and the private `app-releases` bucket registration. It does NOT
-- delete objects from storage automatically; remove them deliberately after
-- exporting anything the owner wants to keep.
--
-- Existing customer apps, accounts, orders and the PWA are untouched.
-- =============================================================================
begin;

drop trigger if exists app_release_events_immutable on public.app_release_events;
drop trigger if exists app_releases_audit on public.app_releases;
drop trigger if exists app_releases_before_write on public.app_releases;

drop function if exists public.publish_app_release(uuid, text);
drop function if exists public.rollback_app_release(uuid, text);
drop function if exists public.disable_app_release(uuid, text);
drop function if exists public.enable_app_release(uuid, text);
drop function if exists public.set_current_app_release(uuid, text, text);
drop function if exists public.current_app_release();
drop function if exists public.app_release_history(integer);
drop function if exists public.app_releases_before_write();
drop function if exists public.app_releases_audit();
drop function if exists public.app_release_events_immutable();

drop policy if exists app_releases_objects_super_admin_read on storage.objects;
drop policy if exists app_releases_objects_super_admin_insert on storage.objects;
drop policy if exists app_releases_objects_super_admin_update on storage.objects;
drop policy if exists app_releases_objects_super_admin_delete on storage.objects;

drop table if exists public.app_release_events;
drop table if exists public.app_release_uploads;
drop table if exists public.app_releases;

-- Table policies reference the wrapper; drop it only after the tables and the
-- storage policies above are gone.
drop function if exists public.app_release_is_super_admin();

delete from storage.buckets where id = 'app-releases';

commit;