-- 008_quotes.sql — quotes (devis), a priced offer sent before any sale
-- (human decision, 2026-12-30).
--
-- A quote is not an invoice: it records no sale, so no Article 18 mention is checked,
-- and it carries no stamp duty, no withholding, no payment method and no discount.
-- Its total due is its total TTC. VAT follows the invoice rules (the supplier's regime
-- and whether the client is subject to VAT); without VAT the rates are NULL and there
-- is no VAT group.
--
-- Quotes are numbered in their own series (`sequence` kind 'quote', per year), taken
-- when the quote is first saved; the printed number is stored then, so a later prefix
-- change never rewrites it. Editing keeps the number, so the date stays in its year.
--
-- Unlike a delivery note a quote stands alone: the company and the client are copied
-- into snapshots at each save, and the totals are stored as computed then. A client
-- referenced by a quote cannot be deleted.

CREATE TABLE quote (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  year            INTEGER NOT NULL,
  number          INTEGER NOT NULL CHECK (number > 0),
  number_text     TEXT    NOT NULL,
  date            TEXT    NOT NULL,
  client_id       INTEGER NOT NULL REFERENCES client (id),
  company_snapshot TEXT   NOT NULL CHECK (json_valid(company_snapshot)),
  client_snapshot  TEXT   NOT NULL CHECK (json_valid(client_snapshot)),
  total_ht        INTEGER NOT NULL,
  total_vat       INTEGER NOT NULL,
  total_ttc       INTEGER NOT NULL,
  created_at      TEXT    NOT NULL,
  UNIQUE (year, number)
);

CREATE INDEX quote_client_id ON quote (client_id);

CREATE TABLE quote_line (
  quote_id             INTEGER NOT NULL REFERENCES quote (id) ON DELETE CASCADE,
  position             INTEGER NOT NULL,
  description          TEXT    NOT NULL,
  quantity_thousandths INTEGER NOT NULL CHECK (quantity_thousandths > 0),
  unit_price           INTEGER NOT NULL CHECK (unit_price >= 0),
  vat_rate_bp          INTEGER,
  line_total_ht        INTEGER NOT NULL,
  PRIMARY KEY (quote_id, position)
);

CREATE TABLE quote_vat_group (
  quote_id INTEGER NOT NULL REFERENCES quote (id) ON DELETE CASCADE,
  rate_bp  INTEGER NOT NULL,
  base_ht  INTEGER NOT NULL,
  vat      INTEGER NOT NULL,
  PRIMARY KEY (quote_id, rate_bp)
);
