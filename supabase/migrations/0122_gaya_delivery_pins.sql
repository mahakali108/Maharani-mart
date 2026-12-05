-- ============================================================================
-- 0122: Activate Gaya-district delivery PINs (owner-requested coverage)
-- ============================================================================
-- 0073 created public.delivery_service_areas but deliberately seeded NO rows:
-- "verified PINs must be explicitly activated by an admin". The owner has now
-- asked for the Gaya-district towns/blocks to be serviceable, so this migration
-- activates the main sub-office PINs of Gaya district, Bihar.
--
-- PINs below are the head/sub-office PINs of each town/block (India Post
-- directory values, cross-checked across listings; Gaya town PINs 823001-
-- 823005 are from the official district site gaya.nic.in):
--
--   823001 Gaya H.O            823002 Gaya R.S / Delha     823003 Manpur
--   823004 Gaya (Bagadaha)     823005 Gaya (ASC Centre)   823311 Atri
--   804403 Belaganj            804404 Chakand (Belaganj)  804424 Paibigha (Belaganj)
--   805131 Wazirganj           824118 Guraru              824201 Barachatti / Dobhi
--   824205 Gurua               824206 Imamganj            824207 Konch
--   824209 Paraiya             824211 Sherghati           824217 Banke Bazar
--   824231 Bodh Gaya           824232 Fatehpur            824233 Khizirsarai
--   824235 Mow (Tekari area)   824236 Tekari
--
-- TERMS: minimum_order_paise = 0 (no minimum) and delivery_fee_paise = 0.
-- The fee MUST stay 0 for now: enforce_self_checkout_delivery_area() refuses
-- online orders for areas with a positive fee (DELIVERY_FEE_NOT_SUPPORTED)
-- until split-order fee allocation exists. Setting a fee here would silently
-- break checkout for that PIN.
--
-- The table stores district/state/PIN only (no area-name column), so town
-- names above are documentation, not data. Village-level PINs inside these
-- blocks (e.g. 824220, 824221) are NOT activated; add them the same way when
-- the owner wants that village covered.
--
-- Rollback: supabase/rollbacks/0122_gaya_delivery_pins.down.sql
-- Apply order: after 0073 (delivery_service_areas).
-- ============================================================================

insert into public.delivery_service_areas
  (district, state, pincode, is_active, minimum_order_paise, delivery_fee_paise)
values
  ('Gaya', 'Bihar', '823001', true, 0, 0),  -- Gaya H.O
  ('Gaya', 'Bihar', '823002', true, 0, 0),  -- Gaya R.S / Delha
  ('Gaya', 'Bihar', '823003', true, 0, 0),  -- Manpur
  ('Gaya', 'Bihar', '823004', true, 0, 0),  -- Gaya (Bagadaha)
  ('Gaya', 'Bihar', '823005', true, 0, 0),  -- Gaya (ASC Centre)
  ('Gaya', 'Bihar', '823311', true, 0, 0),  -- Atri
  ('Gaya', 'Bihar', '804403', true, 0, 0),  -- Belaganj
  ('Gaya', 'Bihar', '804404', true, 0, 0),  -- Chakand (Belaganj block)
  ('Gaya', 'Bihar', '804424', true, 0, 0),  -- Paibigha (Belaganj block)
  ('Gaya', 'Bihar', '805131', true, 0, 0),  -- Wazirganj
  ('Gaya', 'Bihar', '824118', true, 0, 0),  -- Guraru
  ('Gaya', 'Bihar', '824201', true, 0, 0),  -- Barachatti / Dobhi
  ('Gaya', 'Bihar', '824205', true, 0, 0),  -- Gurua
  ('Gaya', 'Bihar', '824206', true, 0, 0),  -- Imamganj
  ('Gaya', 'Bihar', '824207', true, 0, 0),  -- Konch
  ('Gaya', 'Bihar', '824209', true, 0, 0),  -- Paraiya
  ('Gaya', 'Bihar', '824211', true, 0, 0),  -- Sherghati
  ('Gaya', 'Bihar', '824217', true, 0, 0),  -- Banke Bazar
  ('Gaya', 'Bihar', '824231', true, 0, 0),  -- Bodh Gaya
  ('Gaya', 'Bihar', '824232', true, 0, 0),  -- Fatehpur
  ('Gaya', 'Bihar', '824233', true, 0, 0),  -- Khizirsarai
  ('Gaya', 'Bihar', '824235', true, 0, 0),  -- Mow (Tekari area)
  ('Gaya', 'Bihar', '824236', true, 0, 0)   -- Tekari
on conflict do nothing;
