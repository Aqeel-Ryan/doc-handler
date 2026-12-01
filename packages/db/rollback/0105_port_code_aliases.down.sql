-- Rolls back 0105: the old seed codes are the curated seed ports again; the five new seed rows go back to plain UNECE rows (not deleted).
UPDATE ref_unlocode SET source = 'seed', timezone = 'Asia/Shanghai', functions = NULL, name = 'SHANGHAI|SHANGHAI HONGQIAO INTERNATIONAL APT' WHERE code = 'CNSHA';
UPDATE ref_unlocode SET source = 'seed', timezone = 'Asia/Shanghai', functions = NULL, name = 'NINGBO|NINGBO LISHE INTERNATIONAL APT' WHERE code = 'CNNGB';
UPDATE ref_unlocode SET source = 'seed', timezone = 'Asia/Shanghai', functions = NULL, name = 'SHENZHEN|SHENZHEN BAOAN INTERNATIONAL APT' WHERE code = 'CNSZX';
UPDATE ref_unlocode SET source = 'seed', timezone = 'Asia/Shanghai', functions = NULL, name = 'QINGDAO|QINGDAO JIAODONG INTERNATIONAL APT' WHERE code = 'CNTAO';
UPDATE ref_unlocode SET source = 'seed', timezone = 'Asia/Qatar', functions = NULL, name = 'MESAIEED|UMM SAID' WHERE code = 'QAMES';
UPDATE ref_unlocode SET source = 'unlocode', timezone = NULL WHERE code IN ('CNSGH', 'CNNBO', 'CNSNZ', 'CNQIN', 'QAUMS');
