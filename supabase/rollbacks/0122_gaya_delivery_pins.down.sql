-- Rollback for 0122_gaya_delivery_pins.sql
-- Removes the 23 Gaya-district PINs activated by 0122.
-- NOTE: orders.delivery_service_area_id references these rows with
-- ON DELETE RESTRICT, so if any order already references a PIN this delete
-- will fail for that row. Deactivate (is_active = false) instead in that case.

delete from public.delivery_service_areas
 where district = 'Gaya'
   and state = 'Bihar'
   and pincode in (
     '823001', '823002', '823003', '823004', '823005', '823311',
     '804403', '804404', '804424', '805131', '824118', '824201',
     '824205', '824206', '824207', '824209', '824211', '824217',
     '824231', '824232', '824233', '824235', '824236'
   );
