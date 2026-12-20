-- 002_invoice_lifecycle.sql — drafts, issue-time completeness, immutability
-- (docs/PLAN.md tasks 2.4, 2.5 and 7.1).
--
-- 1. A draft may not know its client, its operation date or its snapshots yet: the
--    snapshots are copied at issue time. 001 made them NOT NULL, so `invoice` is
--    rebuilt with SQLite's 12-step procedure (create, copy, drop, rename). The
--    migration runner turns foreign keys off around this file, so dropping the old
--    table does not cascade into invoice_line, and checks the keys before commit.
-- 2. What issueInvoice() guarantees is also a CHECK: an issued row always carries
--    its number, its printed number, its dates, its client and both snapshots.
-- 3. `number_text` stores the printed number (e.g. 2026/0001) at issue time, so a
--    later change of the number format in `setting` cannot rewrite an issued document.
-- 4. Triggers make an issued document and its lines immutable at the database
--    level; only `paid_at` may change (payment is not part of the legal document).
-- 5. `client.withholding_agent` flags the clients that withhold at source.

ALTER TABLE client ADD COLUMN withholding_agent INTEGER NOT NULL DEFAULT 0
  CHECK (withholding_agent IN (0, 1));

CREATE TABLE invoice_new (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  kind                TEXT    NOT NULL CHECK (kind IN ('invoice', 'credit_note')),
  status              TEXT    NOT NULL CHECK (status IN ('draft', 'issued')),
  year                INTEGER,
  number              INTEGER,
  number_text         TEXT,
  operation_date      TEXT,
  issue_date          TEXT,
  client_id           INTEGER REFERENCES client (id),
  company_snapshot    TEXT CHECK (company_snapshot IS NULL OR json_valid(company_snapshot)),
  client_snapshot     TEXT CHECK (client_snapshot IS NULL OR json_valid(client_snapshot)),
  total_ht            INTEGER NOT NULL,
  total_vat           INTEGER NOT NULL,
  total_ttc           INTEGER NOT NULL,
  stamp_duty          INTEGER NOT NULL DEFAULT 0,
  withholding         INTEGER NOT NULL DEFAULT 0,
  net_to_pay          INTEGER NOT NULL DEFAULT 0,
  payment_method      TEXT,
  due_date            TEXT,
  original_invoice_id INTEGER REFERENCES invoice (id),
  paid_at             TEXT,
  created_at          TEXT    NOT NULL,
  UNIQUE (kind, year, number),
  -- An issued document is complete.
  CHECK (status = 'draft' OR (
    year IS NOT NULL AND number IS NOT NULL AND number_text IS NOT NULL
    AND issue_date IS NOT NULL AND operation_date IS NOT NULL AND client_id IS NOT NULL
    AND company_snapshot IS NOT NULL AND client_snapshot IS NOT NULL
  )),
  -- A draft has no number and cannot be paid: both are assigned only after issue.
  CHECK (status = 'issued' OR (
    year IS NULL AND number IS NULL AND number_text IS NULL AND issue_date IS NULL AND paid_at IS NULL
  )),
  -- A credit note always points at the document it cancels; an invoice never does.
  CHECK ((kind = 'credit_note') = (original_invoice_id IS NOT NULL)),
  -- Only an invoice is paid; a credit note is settled by the invoice it cancels.
  CHECK (kind = 'invoice' OR paid_at IS NULL)
);

INSERT INTO invoice_new (
  id, kind, status, year, number, number_text, operation_date, issue_date, client_id,
  company_snapshot, client_snapshot, total_ht, total_vat, total_ttc, stamp_duty,
  withholding, net_to_pay, payment_method, due_date, original_invoice_id, paid_at, created_at
)
SELECT
  id, kind, status, year, number,
  CASE WHEN number IS NULL THEN NULL
       ELSE (CASE kind WHEN 'credit_note' THEN 'AV-' ELSE '' END) || year || '/' || printf('%04d', number)
  END,
  operation_date, issue_date, client_id, company_snapshot, client_snapshot,
  total_ht, total_vat, total_ttc, COALESCE(stamp_duty, 0), COALESCE(withholding, 0),
  COALESCE(net_to_pay, total_ttc + COALESCE(stamp_duty, 0) - COALESCE(withholding, 0)),
  payment_method, due_date, original_invoice_id, paid_at, created_at
FROM invoice;

DROP TABLE invoice;
ALTER TABLE invoice_new RENAME TO invoice;

-- A document is cancelled once, by one credit note for its whole amount.
CREATE UNIQUE INDEX invoice_one_credit_note ON invoice (original_invoice_id)
  WHERE original_invoice_id IS NOT NULL;
CREATE INDEX invoice_by_client ON invoice (client_id);
CREATE INDEX invoice_by_issue_date ON invoice (issue_date);

CREATE TRIGGER invoice_issued_no_delete BEFORE DELETE ON invoice
WHEN OLD.status = 'issued'
BEGIN
  SELECT RAISE(ABORT, 'an issued document cannot be deleted');
END;

CREATE TRIGGER invoice_issued_no_update BEFORE UPDATE ON invoice
WHEN OLD.status = 'issued' AND (
     NEW.id IS NOT OLD.id OR NEW.kind IS NOT OLD.kind OR NEW.status IS NOT OLD.status
  OR NEW.year IS NOT OLD.year OR NEW.number IS NOT OLD.number OR NEW.number_text IS NOT OLD.number_text
  OR NEW.operation_date IS NOT OLD.operation_date OR NEW.issue_date IS NOT OLD.issue_date
  OR NEW.client_id IS NOT OLD.client_id
  OR NEW.company_snapshot IS NOT OLD.company_snapshot OR NEW.client_snapshot IS NOT OLD.client_snapshot
  OR NEW.total_ht IS NOT OLD.total_ht OR NEW.total_vat IS NOT OLD.total_vat OR NEW.total_ttc IS NOT OLD.total_ttc
  OR NEW.stamp_duty IS NOT OLD.stamp_duty OR NEW.withholding IS NOT OLD.withholding
  OR NEW.net_to_pay IS NOT OLD.net_to_pay
  OR NEW.payment_method IS NOT OLD.payment_method OR NEW.due_date IS NOT OLD.due_date
  OR NEW.original_invoice_id IS NOT OLD.original_invoice_id OR NEW.created_at IS NOT OLD.created_at
)
BEGIN
  SELECT RAISE(ABORT, 'an issued document cannot be changed, only its payment date');
END;

CREATE TRIGGER invoice_line_issued_no_insert BEFORE INSERT ON invoice_line
WHEN (SELECT status FROM invoice WHERE id = NEW.invoice_id) = 'issued'
BEGIN
  SELECT RAISE(ABORT, 'the lines of an issued document cannot be changed');
END;

CREATE TRIGGER invoice_line_issued_no_update BEFORE UPDATE ON invoice_line
WHEN (SELECT status FROM invoice WHERE id = OLD.invoice_id) = 'issued'
  OR (SELECT status FROM invoice WHERE id = NEW.invoice_id) = 'issued'
BEGIN
  SELECT RAISE(ABORT, 'the lines of an issued document cannot be changed');
END;

CREATE TRIGGER invoice_line_issued_no_delete BEFORE DELETE ON invoice_line
WHEN (SELECT status FROM invoice WHERE id = OLD.invoice_id) = 'issued'
BEGIN
  SELECT RAISE(ABORT, 'the lines of an issued document cannot be changed');
END;

CREATE TRIGGER invoice_vat_group_issued_no_insert BEFORE INSERT ON invoice_vat_group
WHEN (SELECT status FROM invoice WHERE id = NEW.invoice_id) = 'issued'
BEGIN
  SELECT RAISE(ABORT, 'the VAT groups of an issued document cannot be changed');
END;

CREATE TRIGGER invoice_vat_group_issued_no_update BEFORE UPDATE ON invoice_vat_group
WHEN (SELECT status FROM invoice WHERE id = OLD.invoice_id) = 'issued'
  OR (SELECT status FROM invoice WHERE id = NEW.invoice_id) = 'issued'
BEGIN
  SELECT RAISE(ABORT, 'the VAT groups of an issued document cannot be changed');
END;

CREATE TRIGGER invoice_vat_group_issued_no_delete BEFORE DELETE ON invoice_vat_group
WHEN (SELECT status FROM invoice WHERE id = OLD.invoice_id) = 'issued'
BEGIN
  SELECT RAISE(ABORT, 'the VAT groups of an issued document cannot be changed');
END;
