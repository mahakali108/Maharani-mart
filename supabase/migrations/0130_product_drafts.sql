-- ============================================================================
-- 0130 — BUSINESS ADMIN PRODUCT DRAFTS (owner decision D-07, approved)
-- ============================================================================
-- WHY THIS EXISTS
--   Ajay Kumar (AJAY GENERAL proprietor, role `business_admin`) knows the shop's
--   products better than anyone, but he must not be able to set prices, GST rates,
--   HSN codes, cost or SKUs — those are the owner's controls (0052, 0128). Until
--   now that meant he could not propose a product at all: `products.create` was
--   refused and 0052's column guard refused the money fields.
--
--   This migration adds the missing half of the role split:
--
--     * a Business Admin (or the Super Admin) writes a DRAFT: name, category,
--       brand, unit, description, pack notes, images, and *proposals* for HSN and
--       MRP. Proposals are recorded as text/description and are NEVER copied into
--       `products` automatically.
--     * he submits it. He cannot approve it, and he cannot publish it.
--     * the Super Admin reviews and calls approve_product_draft(), which is the
--       ONLY path that writes `products` and `product_packs` — with the price,
--       GST rate, HSN, cost and SKUs that the Super Admin supplies at approval
--       time.
--
-- WHY THE PUBLISHED PRODUCT IS CREATED INACTIVE
--   Migration 0086 refuses to activate a product without an approved, unexpired
--   Cosmetics/FMCG compliance review (PRODUCT_COMPLIANCE_REQUIRED). Approving a
--   draft is a catalogue decision, not a compliance decision, so the product is
--   created `is_active = false`. It becomes sale-eligible only when the Super
--   Admin completes the existing compliance review and activates it. Nothing here
--   bypasses 0086, 0087 or 0052.
--
-- SAFETY PROPERTIES
--   * RLS: a draft is visible to its author and to the Super Admin only.
--   * A Business Admin may only write content columns, only while the draft is
--     `draft` or `rejected`, and only on his own rows.
--   * Status, reviewer, timestamps and `published_product_id` are RPC-only: the
--     trigger refuses any API-level change to them, so `status = 'approved'`
--     cannot be forged with an UPDATE.
--   * Every RPC asserts the caller's role itself (defence in depth under RLS).
--   * `anon` has no EXECUTE and no table privilege at all.
--   * Rollback: supabase/rollbacks/0130_product_drafts.down.sql
--
-- FORWARD ONLY: this file creates objects; it drops nothing that 0123–0129 own.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. PREFLIGHT — this model needs 0128's role helpers; fail loudly if absent
-- ---------------------------------------------------------------------------
do $preflight$
begin
  if to_regprocedure('public.is_business_admin()') is null
     or to_regprocedure('public.is_super_admin()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0130 requires 0128 (is_business_admin(), is_super_admin()). Apply 0123–0129 in order first.';
  end if;
  if to_regclass('public.categories') is null
     or not exists (
       select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'categories' and column_name = 'compliance_scope'
     ) then
    raise exception 'MIGRATION ORDER VIOLATION: 0130 requires 0086 (categories.compliance_scope) so a draft cannot open a food category.';
  end if;
end;
$preflight$;

-- ---------------------------------------------------------------------------
-- 1. THE DRAFT TABLE
-- ---------------------------------------------------------------------------
create table if not exists public.product_drafts (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'draft'
    check (status in ('draft', 'submitted', 'approved', 'rejected')),
  -- Content the Business Admin owns.
  name text not null check (char_length(btrim(name)) between 1 and 160),
  brand_id uuid references public.brands(id) on delete set null,
  category_id uuid references public.categories(id) on delete set null,
  unit text not null default 'pcs' check (char_length(btrim(unit)) between 1 and 32),
  description text check (description is null or char_length(description) <= 2000),
  pack_notes text check (pack_notes is null or char_length(pack_notes) <= 2000),
  image_urls jsonb not null default '[]'::jsonb
    check (jsonb_typeof(image_urls) = 'array' and jsonb_array_length(image_urls) <= 8),
  -- PROPOSALS. Text only: never copied into products.product_packs by any trigger,
  -- and overwritten from the Super Admin's approval payload if and when published.
  proposed_hsn_code text check (proposed_hsn_code is null or char_length(proposed_hsn_code) <= 20),
  proposed_mrp numeric(12, 2) check (proposed_mrp is null or proposed_mrp >= 0),
  -- Workflow state: RPC-only.
  created_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  submitted_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text check (review_note is null or char_length(review_note) <= 2000),
  published_product_id uuid references public.products(id) on delete set null
);

create index if not exists idx_product_drafts_author on public.product_drafts (created_by, created_at desc);
create index if not exists idx_product_drafts_status on public.product_drafts (status, submitted_at desc);

comment on table public.product_drafts is
  'Business Admin product proposals (0130). A draft is never a product: only approve_product_draft(), Super-Admin-only, writes products/product_packs, and it creates the product inactive because 0086 still requires a compliance review before activation.';

-- ---------------------------------------------------------------------------
-- 2. WRITE GUARD — a draft cannot approve itself
-- ---------------------------------------------------------------------------
-- INVOKER rights on purpose. A SECURITY DEFINER trigger function runs with
-- `current_user` = its owner (postgres), which would make the API check below
-- always false and quietly turn the guard off. 0052's column guard has the same
-- shape for the same reason; this one reads no table, so it needs no privileges.
create or replace function public.guard_product_draft_writes()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_api boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'INSERT' then
    -- The workflow columns are decided by the server, never by the client.
    new.status := 'draft';
    new.submitted_at := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.review_note := null;
    new.published_product_id := null;
    new.created_by := coalesce(new.created_by, auth.uid());
    if v_api and new.created_by is distinct from auth.uid() then
      raise exception 'DRAFT_AUTHOR_MISMATCH: a draft must be authored by the signed-in account.' using errcode = '42501';
    end if;
    return new;
  end if;

  new.updated_at := now();

  -- Inside a SECURITY DEFINER RPC (current_user is the definer) the workflow
  -- columns are allowed to move; every RPC asserts the role itself.
  if not v_api then
    return new;
  end if;

  if new.created_by is distinct from old.created_by then
    raise exception 'DRAFT_AUTHOR_IMMUTABLE: a draft cannot change hands.' using errcode = '42501';
  end if;
  if new.status is distinct from old.status
     or new.submitted_at is distinct from old.submitted_at
     or new.reviewed_by is distinct from old.reviewed_by
     or new.reviewed_at is distinct from old.reviewed_at
     or new.review_note is distinct from old.review_note
     or new.published_product_id is distinct from old.published_product_id then
    raise exception 'DRAFT_WORKFLOW_RPC_ONLY: status, review and publication are changed by the workflow RPCs, not by an UPDATE. A draft cannot approve or publish itself.' using errcode = '42501';
  end if;
  if old.status not in ('draft', 'rejected') then
    raise exception 'DRAFT_LOCKED: only a draft or a rejected draft can be edited. Submitted and approved drafts are read-only.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_product_draft_writes on public.product_drafts;
create trigger trg_guard_product_draft_writes
  before insert or update on public.product_drafts
  for each row execute function public.guard_product_draft_writes();

revoke all on function public.guard_product_draft_writes() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. RLS — author and Super Admin only
-- ---------------------------------------------------------------------------
-- WHY A LOCAL HELPER INSTEAD OF public.is_super_admin()
--   A policy that calls a function records a hard dependency on it. The 0104
--   rollback script drops public.is_super_admin(), and on a fully migrated
--   database that drop would then fail with "other objects depend on it" —
--   a rollback that can no longer run because a later migration leaned on it.
--   This indirection keeps 0130's dependency surface to current_user_role()
--   (0052), which no rollback drops. The workflow RPCs still assert
--   public.is_super_admin() directly; a plpgsql body is not a dependency.
create or replace function public.is_product_draft_reviewer()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(public.current_user_role() = 'super_admin', false)
$$;

-- The author side needs the same treatment: 0128's rollback drops
-- is_business_admin(), and a policy calling it directly would make that rollback
-- fail the same way. A plpgsql body (the RPCs) creates no dependency; a policy
-- expression does.
create or replace function public.is_product_draft_author()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(public.current_user_role() in ('business_admin', 'super_admin'), false)
$$;

revoke all on function public.is_product_draft_reviewer() from public, anon;
revoke all on function public.is_product_draft_author() from public, anon;
grant execute on function public.is_product_draft_reviewer() to authenticated, service_role;
grant execute on function public.is_product_draft_author() to authenticated, service_role;

alter table public.product_drafts enable row level security;

drop policy if exists product_drafts_read on public.product_drafts;
create policy product_drafts_read on public.product_drafts
  for select using (
    public.is_product_draft_reviewer() or created_by = auth.uid()
  );

drop policy if exists product_drafts_insert on public.product_drafts;
create policy product_drafts_insert on public.product_drafts
  for insert with check (
    created_by = auth.uid()
    and public.is_product_draft_author()
  );

drop policy if exists product_drafts_update on public.product_drafts;
create policy product_drafts_update on public.product_drafts
  for update using (
    public.is_product_draft_reviewer()
    or (created_by = auth.uid() and status in ('draft', 'rejected'))
  ) with check (
    -- USING keeps the author inside draft/rejected; the WITH CHECK deliberately
    -- does NOT repeat that predicate, so an attempt to move the status is caught
    -- by the write guard (DRAFT_WORKFLOW_RPC_ONLY) rather than by a bare RLS
    -- denial that reads like a permissions glitch.
    public.is_product_draft_reviewer() or created_by = auth.uid()
  );

drop policy if exists product_drafts_delete on public.product_drafts;
create policy product_drafts_delete on public.product_drafts
  for delete using (
    (created_by = auth.uid() and status = 'draft') or public.is_product_draft_reviewer()
  );

-- No cascade policy for CA, staff, salesman or retailer: they see nothing. The
-- absence is the rule, so it is not restated as a permissive policy.

-- ---------------------------------------------------------------------------
-- 4. submit_product_draft — the author hands the draft to the Super Admin
-- ---------------------------------------------------------------------------
create or replace function public.submit_product_draft(p_draft_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_draft public.product_drafts%rowtype;
  v_scope text;
begin
  if not (public.is_business_admin() or public.is_super_admin()) then
    raise exception 'DRAFT_FORBIDDEN: only the Business Admin (or the Super Admin) may submit a product draft.' using errcode = '42501';
  end if;

  select * into v_draft from public.product_drafts where id = p_draft_id for update;
  if not found then
    raise exception 'DRAFT_NOT_FOUND: no product draft with that id.' using errcode = 'P0002';
  end if;
  if v_draft.created_by is distinct from auth.uid() and not public.is_super_admin() then
    raise exception 'DRAFT_FORBIDDEN: this draft belongs to another account.' using errcode = '42501';
  end if;
  if v_draft.status not in ('draft', 'rejected') then
    raise exception 'DRAFT_STATE: only a draft or a rejected draft can be submitted (status is %).', v_draft.status using errcode = '22023';
  end if;
  if v_draft.category_id is null then
    raise exception 'DRAFT_INCOMPLETE: choose a category before submitting — it decides the compliance scope.' using errcode = '22023';
  end if;

  -- Same rule as 0086: only owner-classified Cosmetics and FMCG categories.
  select compliance_scope into v_scope from public.categories where id = v_draft.category_id;
  if v_scope is null or v_scope not in ('cosmetics', 'fmcg') then
    raise exception 'CATALOG_CATEGORY_BLOCKED: only Cosmetics and non-food FMCG categories may hold products. This platform does not sell food.' using errcode = '23514';
  end if;

  update public.product_drafts
     set status = 'submitted',
         submitted_at = now(),
         review_note = null,
         updated_at = now()
   where id = p_draft_id;

  return jsonb_build_object('id', p_draft_id, 'status', 'submitted');
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. approve_product_draft — Super Admin only, the ONLY publish path
-- ---------------------------------------------------------------------------
create or replace function public.approve_product_draft(
  p_draft_id uuid,
  p_sku_code text,
  p_base_price numeric,
  p_gst_percent numeric,
  p_hsn_code text,
  p_cost_price numeric,
  p_packs jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_draft public.product_drafts%rowtype;
  v_pack jsonb;
  v_count integer := 0;
  v_product_id uuid;
begin
  if not public.is_super_admin() then
    raise exception 'DRAFT_FORBIDDEN: only the Super Admin may approve and publish a product draft.' using errcode = '42501';
  end if;

  select * into v_draft from public.product_drafts where id = p_draft_id for update;
  if not found then
    raise exception 'DRAFT_NOT_FOUND: no product draft with that id.' using errcode = 'P0002';
  end if;
  if v_draft.status <> 'submitted' then
    raise exception 'DRAFT_STATE: only a submitted draft can be approved (status is %).', v_draft.status using errcode = '22023';
  end if;
  if v_draft.category_id is null then
    raise exception 'DRAFT_INCOMPLETE: the draft has no category, so no product can be created from it.' using errcode = '22023';
  end if;
  if p_sku_code is null or btrim(p_sku_code) = '' then
    raise exception 'DRAFT_PRICE_REQUIRED: the Super Admin must supply the SKU code at approval time.' using errcode = '22023';
  end if;
  if p_base_price is null or p_base_price < 0 or p_gst_percent is null or p_gst_percent < 0 then
    raise exception 'DRAFT_PRICE_REQUIRED: the Super Admin must supply the base price and GST rate at approval time.' using errcode = '22023';
  end if;
  if p_packs is null or jsonb_typeof(p_packs) <> 'array' or jsonb_array_length(p_packs) = 0 then
    raise exception 'DRAFT_PACKS_REQUIRED: at least one pack (name, SKU, units per case, base price, case price) is required.' using errcode = '22023';
  end if;

  -- Created INACTIVE on purpose: 0086 requires an approved compliance review
  -- before a product may be active, and that review is a separate decision.
  insert into public.products (
    sku_code, name, brand_id, category_id, unit, units_per_case,
    base_price, cost_price, gst_percent, hsn_code, description, is_active, created_by
  ) values (
    btrim(p_sku_code), v_draft.name, v_draft.brand_id, v_draft.category_id,
    v_draft.unit, 1, p_base_price, p_cost_price, p_gst_percent,
    nullif(btrim(coalesce(p_hsn_code, '')), ''), v_draft.description, false, auth.uid()
  ) returning id into v_product_id;

  for v_pack in select * from jsonb_array_elements(p_packs) loop
    if coalesce(v_pack ->> 'pack_name', '') = ''
       or coalesce(v_pack ->> 'pack_sku_code', '') = ''
       or (v_pack ->> 'base_price') is null
       or (v_pack ->> 'case_price') is null then
      raise exception 'DRAFT_PACKS_REQUIRED: every pack needs pack_name, pack_sku_code, base_price and case_price.' using errcode = '22023';
    end if;

    insert into public.product_packs (
      product_id, pack_name, pack_sku_code, units_per_case, base_price, cost_price,
      mrp, ptr, wholesale_price, case_price, moq, stock_quantity, allow_loose_pieces,
      image_url, is_active, sort_order, created_by
    ) values (
      v_product_id,
      v_pack ->> 'pack_name',
      v_pack ->> 'pack_sku_code',
      coalesce((v_pack ->> 'units_per_case')::integer, 1),
      (v_pack ->> 'base_price')::numeric,
      nullif(v_pack ->> 'cost_price', '')::numeric,
      nullif(v_pack ->> 'mrp', '')::numeric,
      nullif(v_pack ->> 'ptr', '')::numeric,
      nullif(v_pack ->> 'wholesale_price', '')::numeric,
      (v_pack ->> 'case_price')::numeric,
      greatest(coalesce((v_pack ->> 'moq')::integer, 1), 1),
      coalesce((v_pack ->> 'stock_quantity')::integer, 0),
      coalesce((v_pack ->> 'allow_loose_pieces')::boolean, false),
      nullif(v_pack ->> 'image_url', ''),
      true,
      v_count,
      auth.uid()
    );
    v_count := v_count + 1;
  end loop;

  update public.product_drafts
     set status = 'approved',
         reviewed_by = auth.uid(),
         reviewed_at = now(),
         published_product_id = v_product_id,
         updated_at = now()
   where id = p_draft_id;

  return jsonb_build_object(
    'draftId', p_draft_id,
    'productId', v_product_id,
    'packs', v_count,
    'active', false,
    'note', 'Product created inactive. Migration 0086 still requires an approved compliance review before activation.'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. reject_product_draft — Super Admin returns it with a reason
-- ---------------------------------------------------------------------------
create or replace function public.reject_product_draft(p_draft_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text;
begin
  if not public.is_super_admin() then
    raise exception 'DRAFT_FORBIDDEN: only the Super Admin may reject a product draft.' using errcode = '42501';
  end if;

  select status into v_status from public.product_drafts where id = p_draft_id for update;
  if v_status is null then
    raise exception 'DRAFT_NOT_FOUND: no product draft with that id.' using errcode = 'P0002';
  end if;
  if v_status <> 'submitted' then
    raise exception 'DRAFT_STATE: only a submitted draft can be rejected (status is %).', v_status using errcode = '22023';
  end if;

  update public.product_drafts
     set status = 'rejected',
         reviewed_by = auth.uid(),
         reviewed_at = now(),
         review_note = nullif(btrim(coalesce(p_note, '')), ''),
         updated_at = now()
   where id = p_draft_id;

  return jsonb_build_object('id', p_draft_id, 'status', 'rejected');
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. GRANTS — authenticated only; anon is closed
-- ---------------------------------------------------------------------------
revoke all on table public.product_drafts from anon;
grant select, insert, update, delete on table public.product_drafts to authenticated;

revoke all on function public.submit_product_draft(uuid) from public, anon;
revoke all on function public.approve_product_draft(uuid, text, numeric, numeric, text, numeric, jsonb) from public, anon;
revoke all on function public.reject_product_draft(uuid, text) from public, anon;
grant execute on function public.submit_product_draft(uuid) to authenticated, service_role;
grant execute on function public.approve_product_draft(uuid, text, numeric, numeric, text, numeric, jsonb) to authenticated, service_role;
grant execute on function public.reject_product_draft(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. VERIFICATION — fail rather than report success falsely
-- ---------------------------------------------------------------------------
do $verify$
declare
  v_missing text[] := '{}';
begin
  if to_regclass('public.product_drafts') is null then
    v_missing := v_missing || 'table product_drafts';
  end if;
  if not (select relrowsecurity from pg_class where oid = to_regclass('public.product_drafts')) then
    v_missing := v_missing || 'RLS not enabled';
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'product_drafts') <> 4 then
    v_missing := v_missing || 'expected 4 policies';
  end if;
  if to_regprocedure('public.submit_product_draft(uuid)') is null
     or to_regprocedure('public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)') is null
     or to_regprocedure('public.reject_product_draft(uuid,text)') is null then
    v_missing := v_missing || 'missing workflow RPC';
  end if;
  if to_regprocedure('public.is_product_draft_reviewer()') is null
     or to_regprocedure('public.is_product_draft_author()') is null then
    v_missing := v_missing || 'missing draft RLS helper';
  end if;
  if has_function_privilege('anon', 'public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)', 'execute') then
    v_missing := v_missing || 'anon can execute approve_product_draft';
  end if;
  if has_table_privilege('anon', 'public.product_drafts', 'select') then
    v_missing := v_missing || 'anon can read drafts';
  end if;
  if not has_function_privilege('authenticated', 'public.submit_product_draft(uuid)', 'execute') then
    v_missing := v_missing || 'authenticated cannot submit';
  end if;
  if array_length(v_missing, 1) is not null then
    raise exception '0130 VERIFY FAILED: %', array_to_string(v_missing, ', ');
  end if;
  raise notice '0130: product drafts installed (RLS, 4 policies, 3 RPCs, anon closed).';
end;
$verify$;

-- ============================================================================
-- END OF MIGRATION — no data inserted, no existing row modified.
-- ============================================================================
