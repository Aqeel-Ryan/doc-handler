-- 0005: two things a person must decide, each recorded.
-- 1. A customer made from a mail has a name that is not confirmed (read from a signature, taken from the email domain, or the contact's own name).
--    Sourcing may go on; a quotation cannot be drafted until a person confirms the name (one click, or an edit).
-- 2. A possible duplicate holds partner requests until a person releases the hold, with a note.
ALTER TABLE customer
  ADD COLUMN name_confirmed boolean NOT NULL DEFAULT true,
  ADD COLUMN name_source text CHECK (name_source IN ('signature', 'request', 'domain', 'contact', 'person')),
  ADD COLUMN name_confirmed_by text,
  ADD COLUMN name_confirmed_at timestamptz;
ALTER TABLE rfq
  ADD COLUMN hold_released_at timestamptz,
  ADD COLUMN hold_released_by text,
  ADD COLUMN hold_release_note text;
