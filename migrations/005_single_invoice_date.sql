-- 005_single_invoice_date.sql — one date per invoice, chosen by the user
-- (human decision, 2026-12-26; PROGRESS.md 2.7).
--
-- 1. The due date is gone: `invoice.due_date` is dropped.
-- 2. The date the user picks is both the invoice date and the operation date: the
--    application writes it to `issue_date` and to `operation_date` (kept because the
--    issued-row CHECK of 002 requires it). Existing rows keep their values; the app
--    reads `issue_date`, or `operation_date` for an unnumbered draft.
-- 3. The date of a numbered document may now change, but never out of the year of
--    its number: `invoice_issued_identity_fixed` is rebuilt without `issue_date` and
--    with that year check.

ALTER TABLE invoice DROP COLUMN due_date;

DROP TRIGGER invoice_issued_identity_fixed;

CREATE TRIGGER invoice_issued_identity_fixed BEFORE UPDATE ON invoice
WHEN OLD.status = 'issued' AND (
     NEW.id IS NOT OLD.id OR NEW.kind IS NOT OLD.kind OR NEW.status IS NOT OLD.status
  OR NEW.year IS NOT OLD.year OR NEW.number IS NOT OLD.number OR NEW.number_text IS NOT OLD.number_text
  OR CAST(substr(NEW.issue_date, 1, 4) AS INTEGER) IS NOT OLD.year
  OR NEW.original_invoice_id IS NOT OLD.original_invoice_id OR NEW.created_at IS NOT OLD.created_at
)
BEGIN
  SELECT RAISE(ABORT, 'the number, year and kind of an issued document cannot be changed, nor its date moved to another year');
END;
