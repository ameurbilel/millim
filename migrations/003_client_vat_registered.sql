-- 003_client_vat_registered.sql — whether a client is subject to VAT
-- ("assujetti à la TVA").
--
-- 1. `client.vat_registered` defaults to 1: a client is taken as subject to VAT
--    unless the user says otherwise.
-- 2. A Tunisian matricule fiscal carries the answer in its VAT code letter
--    (A, B, D, P = subject; N = not subject; src/shared/tax-id.ts). Existing
--    Tunisian clients whose stored, normalized matricule has code N are set to 0,
--    so the flag agrees with the identifier from the start. Foreign identifiers are
--    free text and are not read.

ALTER TABLE client ADD COLUMN vat_registered INTEGER NOT NULL DEFAULT 1
  CHECK (vat_registered IN (0, 1));

UPDATE client SET vat_registered = 0
WHERE type <> 'foreign'
  AND tax_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][A-Z]/N/[A-Z]/[0-9][0-9][0-9]';
