-- 007_invoice_stamp_choice.sql — the stamp duty can be left off one invoice
-- (human decision, 2026-12-26; PROGRESS.md 2.10).
--
-- `invoice.stamp_duty_applied` records the "Timbre fiscal" checkbox of the invoice:
-- 1 adds the stamp duty configured in Settings (the default, as before), 0 leaves it
-- off. The amount stays in `stamp_duty`; the flag is kept apart so an edit shows the
-- choice even when Settings has no stamp duty configured. Existing rows keep 1.

ALTER TABLE invoice ADD COLUMN stamp_duty_applied INTEGER NOT NULL DEFAULT 1
  CHECK (stamp_duty_applied IN (0, 1));
