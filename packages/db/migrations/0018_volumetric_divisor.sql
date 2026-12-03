-- The company's volumetric divisor (cm3 per kg) for air freight: chargeable weight = the greater of the actual kg and volume / divisor.
ALTER TABLE company_setting ADD COLUMN volumetric_divisor int NOT NULL DEFAULT 6000 CHECK (volumetric_divisor BETWEEN 1000 AND 20000);
