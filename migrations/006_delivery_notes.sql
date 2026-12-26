-- 006_delivery_notes.sql — one delivery note (bon de livraison) per invoice
-- (human decision, 2026-12-26).
--
-- CTVA art. 18 § III-3: a delivery note stands in for the invoice during transport when
-- it carries its date, the names and addresses of the supplier and of the client, and
-- the nature and quantity of the goods; "toutes les dispositions relatives à la facture
-- sont applicables aux bons de livraison", so it is numbered in its own uninterrupted
-- series (`sequence` kind 'delivery_note', per year). Prices are optional and left out.
--
-- The note mirrors its invoice: client, company, date and lines are read from the
-- invoice row and its lines, never copied here, so the two cannot drift apart when the
-- invoice is edited. Only the identity of the note is stored. Deleting the invoice
-- deletes its note.

CREATE TABLE delivery_note (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id  INTEGER NOT NULL UNIQUE REFERENCES invoice (id) ON DELETE CASCADE,
  year        INTEGER NOT NULL,
  number      INTEGER NOT NULL CHECK (number > 0),
  number_text TEXT    NOT NULL,
  created_at  TEXT    NOT NULL,
  UNIQUE (year, number)
);
