-- 004_editable_invoices.sql — invoices are saved directly and stay editable and
-- deletable (human decision, 2026-12-26; PROGRESS.md 2.6).
--
-- 1. The immutability triggers of 002 are dropped: an issued document, its lines and
--    its VAT groups may now be changed or deleted by the application.
-- 2. What identifies a numbered document stays fixed at the database level: its kind,
--    status, year, number, printed number, issue date, the invoice a credit note
--    cancels, and its creation stamp. Editing never renumbers a document.

DROP TRIGGER invoice_issued_no_delete;
DROP TRIGGER invoice_issued_no_update;
DROP TRIGGER invoice_line_issued_no_insert;
DROP TRIGGER invoice_line_issued_no_update;
DROP TRIGGER invoice_line_issued_no_delete;
DROP TRIGGER invoice_vat_group_issued_no_insert;
DROP TRIGGER invoice_vat_group_issued_no_update;
DROP TRIGGER invoice_vat_group_issued_no_delete;

CREATE TRIGGER invoice_issued_identity_fixed BEFORE UPDATE ON invoice
WHEN OLD.status = 'issued' AND (
     NEW.id IS NOT OLD.id OR NEW.kind IS NOT OLD.kind OR NEW.status IS NOT OLD.status
  OR NEW.year IS NOT OLD.year OR NEW.number IS NOT OLD.number OR NEW.number_text IS NOT OLD.number_text
  OR NEW.issue_date IS NOT OLD.issue_date OR NEW.original_invoice_id IS NOT OLD.original_invoice_id
  OR NEW.created_at IS NOT OLD.created_at
)
BEGIN
  SELECT RAISE(ABORT, 'the number, year, issue date and kind of an issued document cannot be changed');
END;
