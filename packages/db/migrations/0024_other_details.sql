-- 0024: everything else printed on a document.
-- The extraction returns, beside the catalogue fields, every other value printed on the document (a rate, a validity
-- date, a contact, a term), each grounded verbatim in the blocks it cites. They are kept here for people to read in
-- Review: never extracted_field rows, so no rule, verifier or gate ever sees them. NULL: read before this existed.
ALTER TABLE document_version ADD COLUMN other_details jsonb;
