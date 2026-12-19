-- 001_init.sql — initial schema (docs/PLAN.md, phase 2).
--
-- Storage conventions, fixed for every table below:
--   amounts   INTEGER, in millimes (1 TND = 1000 millimes), never a float
--   rates     INTEGER, in basis points (19 % = 1900)
--   quantities INTEGER, in thousandths (1.25 units = 1250)
--   dates     TEXT, 'YYYY-MM-DD'
--   timestamps TEXT, ISO-8601 UTC
--   JSON      TEXT
-- PRAGMA foreign_keys = ON is NOT set here: src/main/db.ts sets it on every
-- connection, so a database opened without this file still enforces the keys.

-- Exactly one company profile: the app issues invoices for a single supplier.
CREATE TABLE company (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  legal_name  TEXT    NOT NULL,
  tax_id      TEXT    NOT NULL,
  address     TEXT    NOT NULL,
  phone       TEXT,
  email       TEXT,
  rib         TEXT,
  logo_path   TEXT,
  vat_regime  TEXT    NOT NULL CHECK (vat_regime IN ('real', 'flat_rate')),
  currency    TEXT    NOT NULL DEFAULT 'TND'
);

CREATE TABLE client (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  type       TEXT    NOT NULL CHECK (type IN ('company', 'individual', 'foreign')),
  name       TEXT    NOT NULL,
  tax_id     TEXT,
  address    TEXT,
  email      TEXT,
  phone      TEXT,
  created_at TEXT    NOT NULL
);

CREATE TABLE product (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  label        TEXT    NOT NULL,
  unit         TEXT,
  unit_price   INTEGER NOT NULL CHECK (unit_price >= 0),
  vat_rate_bp  INTEGER NOT NULL
);

-- An issued invoice is immutable: the company and client rows are copied into
-- company_snapshot and client_snapshot as JSON so later edits cannot change an
-- already issued document. year and number stay NULL while the row is a draft
-- and are filled in by issueInvoice(), which also flips status to 'issued'.
CREATE TABLE invoice (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  kind               TEXT    NOT NULL CHECK (kind IN ('invoice', 'credit_note')),
  status             TEXT    NOT NULL CHECK (status IN ('draft', 'issued')),
  year               INTEGER,
  number             INTEGER,
  operation_date     TEXT    NOT NULL,
  issue_date         TEXT,
  client_id          INTEGER NOT NULL REFERENCES client (id),
  company_snapshot   TEXT    NOT NULL,
  client_snapshot    TEXT    NOT NULL,
  total_ht           INTEGER NOT NULL,
  total_vat          INTEGER NOT NULL,
  total_ttc          INTEGER NOT NULL,
  stamp_duty         INTEGER,
  withholding        INTEGER,
  net_to_pay         INTEGER,
  payment_method     TEXT,
  due_date           TEXT,
  original_invoice_id INTEGER REFERENCES invoice (id),
  paid_at            TEXT,
  created_at         TEXT    NOT NULL,
  UNIQUE (kind, year, number)
);

CREATE TABLE invoice_line (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id          INTEGER NOT NULL REFERENCES invoice (id) ON DELETE CASCADE,
  position            INTEGER NOT NULL,
  description         TEXT    NOT NULL,
  quantity_thousandths INTEGER NOT NULL,
  unit_price          INTEGER NOT NULL,
  discount_bp         INTEGER NOT NULL,
  vat_rate_bp         INTEGER,
  line_total_ht       INTEGER NOT NULL
);

CREATE TABLE invoice_vat_group (
  invoice_id INTEGER NOT NULL REFERENCES invoice (id) ON DELETE CASCADE,
  rate_bp    INTEGER NOT NULL,
  base_ht    INTEGER NOT NULL,
  vat        INTEGER NOT NULL,
  PRIMARY KEY (invoice_id, rate_bp)
);

-- One row per (kind, year): the counter a gapless number is taken from.
CREATE TABLE sequence (
  kind        TEXT    NOT NULL,
  year        INTEGER NOT NULL,
  last_number INTEGER NOT NULL,
  PRIMARY KEY (kind, year)
);

CREATE TABLE setting (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
