# RULES.md

Read this file and `PROGRESS.md` at the start of every session. The full plan is in `docs/PLAN.md`.

## Project

Electron desktop app (TypeScript, React, SQLite) that creates invoices following Tunisian law. It works offline on one machine.

## Working rules

1. Work on ONE task at a time, taken from `docs/PLAN.md`. Do not start the next task before the check of the current task passes.
2. Keep each task small: at most about 150 changed lines and 3 files. If a task needs more, split it and write the split in `PROGRESS.md`.
3. Use only the libraries listed in the plan. Do not add or swap any library without asking the human.
4. Never invent a legal rule, tax rate or invoice field. Read them from `src/shared/tax-rules.ts` and the legal section of `docs/PLAN.md`. If a rule is missing, write `TODO(LEGAL): <question>` in the code and stop.
5. All money is an integer number of millimes (1 TND = 1000 millimes). VAT rates are integers in basis points (19% = 1900). Never use floating point for amounts or rates.
6. After each task run `npm run typecheck && npm test`. If both pass, commit with the message `<task number>: <what changed>`, then append two lines to `PROGRESS.md` (what is done, what is next).
7. At each gate (after phases 1, 2, 6 and 8) stop and wait for the human to review.
8. If a check fails twice, stop. Write the error and what you tried in `PROGRESS.md` instead of trying random fixes.

## Code rules

- Business logic (money, VAT, totals, validation) lives in `src/shared/` as pure functions with no Electron or database imports, and every function has tests.
- The UI never recomputes totals. It calls `invoice-calc.ts`.
- Every form and every IPC payload is validated with `zod`.
- `contextIsolation` stays on and `nodeIntegration` stays off. The UI talks to the main process only through the typed preload API.
- An invoice is numbered when it is saved; there is no draft step. It stays editable and deletable (human decision, 2026-12-26, against the gapless-series practice; see `PROGRESS.md` 2.6). Editing never changes its number, year or issue date. Deleting the latest number of a year gives it back; deleting any other number leaves a gap, and the UI warns before it. A credit note still cancels an invoice; an invoice a credit note cancels is locked until the credit note is deleted.
- Invoice numbers are sequential per year and per document type, and are assigned only when the invoice is saved.
- Do not touch files outside the list given in the task.

## When finishing a task, report

- the files you changed
- the output of `npm run typecheck && npm test`
- anything you were unsure about, written as `TODO(LEGAL)` or a question for the human
