-- Seconds spent in each pipeline stage for the latest processing of this version:
-- {"cleanup_s", "ocr_s", "classify_s", "extract_s", "vision_s", "validators_s", "total_s", "extract_cached", "ocr_source", "ended", "at"}
-- A stage that did not run is null. Rewritten on every reprocess.
ALTER TABLE document_version ADD COLUMN stage_timings jsonb;
