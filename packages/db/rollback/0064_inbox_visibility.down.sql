-- Rolls back 0064_inbox_visibility.
DROP POLICY IF EXISTS shipment_visibility_select ON inbound_triage;
DROP POLICY IF EXISTS shipment_visibility_update ON inbound_triage;
DROP POLICY IF EXISTS shipment_visibility_delete ON inbound_triage;
DROP POLICY IF EXISTS shipment_visibility_select ON inbound_mail;
DROP POLICY IF EXISTS shipment_visibility_update ON inbound_mail;
DROP POLICY IF EXISTS shipment_visibility_delete ON inbound_mail;
DROP POLICY IF EXISTS shipment_visibility_select ON inbox_item_event;
DROP POLICY IF EXISTS shipment_visibility_update ON inbox_item_event;
DROP POLICY IF EXISTS shipment_visibility_delete ON inbox_item_event;
DROP FUNCTION app_inbox_visible(uuid, uuid);
