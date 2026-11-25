-- 0105_port_code_aliases: DATA ONLY (no schema change). The curated seed listed five codes that UNECE's table does not give to the sea port: CNSHA, CNNGB, CNSZX and CNTAO are airport entries
-- there (function 4), and QAMES is not in the table (Mesaieed is QAUMS). The seed now holds the UNECE seaport codes (CNSGH, CNNBO, CNSNZ, CNQIN, QAUMS); the old codes stay valid as aliases in code
-- (packages/kernel/src/port-codes.ts): on a sea leg they mean the same place, on an air leg CNSHA is Shanghai Hongqiao Airport again.
-- This only repairs ref_unlocode rows that the old seed wrote; no row is deleted and nothing else is touched. Rows saved elsewhere with an old code (legs, rate lines, rules) keep it and still match.
-- Rollback: packages/db/rollback/0105_port_code_aliases.down.sql.
INSERT INTO ref_unlocode (code, country, name, timezone, source, functions) VALUES
  ('CNSGH', 'CN', 'SHANGHAI', 'Asia/Shanghai', 'seed', '12345---'),
  ('CNNBO', 'CN', 'NINGBO', 'Asia/Shanghai', 'seed', '12-4----'),
  ('CNSNZ', 'CN', 'SHENZHEN', 'Asia/Shanghai', 'seed', '12345---'),
  ('CNQIN', 'CN', 'QINGDAO', 'Asia/Shanghai', 'seed', '12-45---'),
  ('QAUMS', 'QA', 'MESAIEED|UMM SAID|UMM SAID MESAIEED', 'Asia/Qatar', 'seed', '1-3-----')
ON CONFLICT (code) DO UPDATE SET timezone = EXCLUDED.timezone, source = 'seed', functions = coalesce(ref_unlocode.functions, EXCLUDED.functions),
  name = (SELECT string_agg(n, '|' ORDER BY o) FROM (SELECT n, min(o) AS o FROM unnest(string_to_array(EXCLUDED.name, '|') || string_to_array(ref_unlocode.name, '|')) WITH ORDINALITY AS u(n, o) GROUP BY n) x);

-- the old codes go back to what UNECE says they are (an airport), no longer curated seed ports
UPDATE ref_unlocode SET source = 'unlocode', timezone = NULL, functions = '---4----', name = 'Shanghai Hongqiao International Apt' WHERE code = 'CNSHA' AND source = 'seed';
UPDATE ref_unlocode SET source = 'unlocode', timezone = NULL, functions = '---4----', name = 'Ningbo Lishe International Apt' WHERE code = 'CNNGB' AND source = 'seed';
UPDATE ref_unlocode SET source = 'unlocode', timezone = NULL, functions = '---45---', name = 'Shenzhen Baoan International Apt' WHERE code = 'CNSZX' AND source = 'seed';
UPDATE ref_unlocode SET source = 'unlocode', timezone = NULL, functions = '---4----', name = 'Qingdao Jiaodong International Apt' WHERE code = 'CNTAO' AND source = 'seed';
-- QAMES is not a UNECE code: kept (nothing is deleted), marked retired and no longer answering to "Mesaieed"
UPDATE ref_unlocode SET source = 'retired', timezone = NULL, functions = NULL, name = 'QAMES (retired seed code, see QAUMS)' WHERE code = 'QAMES' AND source = 'seed';
