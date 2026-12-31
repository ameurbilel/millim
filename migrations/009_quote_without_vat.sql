-- 009_quote_without_vat.sql — quotes show no VAT and may have no client
-- (human decision, 2026-12-31; PROGRESS.md 2.15).
--
-- 1. A quote carries no VAT: `quote_vat_group`, `quote_line.vat_rate_bp`,
--    `quote.total_vat` and `quote.total_ttc` are dropped. A quote's total is its
--    `total_ht`, the sum of its lines. Existing quotes keep their lines and total HT.
-- 2. The client is optional: `quote.client_id` and `quote.client_snapshot` may be
--    NULL, always together. SQLite cannot relax NOT NULL in place, so `quote` is
--    rebuilt (create, copy, drop, rename); foreign keys are off during migrations.

DROP TABLE quote_vat_group;

ALTER TABLE quote_line DROP COLUMN vat_rate_bp;

CREATE TABLE quote_new (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  year             INTEGER NOT NULL,
  number           INTEGER NOT NULL CHECK (number > 0),
  number_text      TEXT    NOT NULL,
  date             TEXT    NOT NULL,
  client_id        INTEGER REFERENCES client (id),
  company_snapshot TEXT    NOT NULL CHECK (json_valid(company_snapshot)),
  client_snapshot  TEXT    CHECK (client_snapshot IS NULL OR json_valid(client_snapshot)),
  total_ht         INTEGER NOT NULL,
  created_at       TEXT    NOT NULL,
  UNIQUE (year, number),
  CHECK ((client_id IS NULL) = (client_snapshot IS NULL))
);

INSERT INTO quote_new (id, year, number, number_text, date, client_id, company_snapshot, client_snapshot, total_ht, created_at)
SELECT id, year, number, number_text, date, client_id, company_snapshot, client_snapshot, total_ht, created_at
FROM quote;

DROP TABLE quote;

ALTER TABLE quote_new RENAME TO quote;

CREATE INDEX quote_client_id ON quote (client_id);
