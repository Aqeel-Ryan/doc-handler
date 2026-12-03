-- 0002: where a company place alias came from. 'starter' = the product's starting set for the main Gulf seaports
-- (visible and editable in Settings); 'confirmed' = a person confirmed it on an RFQ; 'manual' = typed in Settings.
ALTER TABLE company_port_alias
  ADD COLUMN source text NOT NULL DEFAULT 'confirmed' CHECK (source IN ('starter', 'confirmed', 'manual'));
