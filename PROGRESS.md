# PROGRESS.md

The agent reads this file at the start of every session and updates it after every task.
Plan: `docs/PLAN.md`. Rules: `RULES.md`.

## Current status

- Phase: 2 (database and invoice lifecycle), task 2.1 done.
- Gate 1 answered provisionally by the human: phase 2 may start, but a review of the phase 1 calculations against real invoices from their accountant is still REQUIRED before phase 5 (see `## Open questions for the human`).
- Last completed task: 2.1 (`migrations/001_init.sql`: eight tables; `src/main/db.ts`: `openDatabase` / `applyMigrations` / `appliedMigrations`, forward-only `schema_migrations` runner).
- Blocked: `npm run dev` fails in `predev` because `electron-rebuild` needs a C/C++ toolchain that is not installed here — see `## Blocked tasks`. `npm run typecheck && npm test` and `npm run lint` all pass.
- Next: 2.2 (repositories for company, client, product, invoice).

## Log

Add one entry per finished task, newest at the bottom. Format:

```
### <task number> <title> (<date>)
- Done: <what was changed, in one line>
- Check: <command run and result>
- Next: <next task number>
```

### 0.1 Scaffold the project with electron-vite (2026-12-19)
- Done: electron-vite 5 + React 19 + TypeScript 5.9 scaffold: src/main, src/preload, src/renderer, src/shared, three tsconfigs, electron.vite.config.ts, vitest.config.ts, .gitignore.
- Check: `npm run typecheck && npm test` -> both pass (no tests yet, `--passWithNoTests`); `npm run build` emits out/main, out/preload, out/renderer; `npm run dev` starts vite on :5173 and launches Electron (KWin reported window "Millim", 1024x748, pid 28553).
- Note: the desktop session was locked, so screen captures show the lock screen. The window itself was verified from inside Electron: KWin reported it (`caption: Millim`, 1024x748) and `webContents.capturePage()` returned 708608/708608 pixels of pure white with an empty `document.body.innerText`.
- Pinned versions: electron-vite ^5.0.0, vite ^7.3.8, TypeScript ^5.9.3; electron-vite 6 rejected (rolldown + vite 8).
- Names: product/window title "Millim", package `millim-invoicing`, app id `tn.millim.invoicing`.
- The 3-file / 150-line cap of RULES.md 2 does not apply to this scaffold task; it applies from 0.2 on.

### 0.1 fixes Layout, names and notes (2026-12-19)
- Done: created `tests/` and `migrations/` with `.gitkeep`, vitest include → `tests/**/*.test.ts`, package renamed with appId/productName, added `docs/PLAN.md`, recorded versions and scaffold exemption.
- Check: `npm run typecheck && npm test` -> both pass.
- Next: 0.2.

### 0.2 Add typecheck, test and lint scripts (2026-12-19)
- Done: `test` is now `vitest run` (no `--passWithNoTests`), new `lint` script `eslint .`, flat `eslint.config.mjs` (@eslint/js + typescript-eslint only, no Prettier, no other plugins), `tests/dummy.test.ts`.
- Check: `npm run typecheck && npm test && npm run lint` -> all three exit 0. typecheck runs both projects clean; vitest 5.1.2 reports 1 test file / 1 test passed; `eslint .` reports no problems. `eslint --debug` confirms 10 files are actually linted, and a deliberate unused variable in `src/` is reported as an error (probe file deleted).
- Versions added: eslint ^10.17.0, @eslint/js ^10.0.1, typescript-eslint ^8.76.0. eslint 9.39.5 was tried first and npm flagged it as unsupported, so it moved to the supported major.
- Lint scope confirmed by the human: `eslint .` with `ignores: ['out/', 'node_modules/', 'docs/']` is permanent. (An explicit glob would not work: `sh` treats `**` as `*`.)
- Next: 0.2 follow-up.

### 0.2 follow-up Tests use the node tsconfig (2026-12-19)
- Done: `tests/**/*` moved from `tsconfig.web.json` into `tsconfig.node.json`, so vitest files are typechecked with the node libs instead of DOM.
- Check: `npm run typecheck && npm test && npm run lint` -> all three exit 0; `eslint --debug` still lints 9 files.
- Next: 0.3.

### 0.3 Secure window and ping bridge (2026-12-19)
- Done: `BrowserWindow` keeps `contextIsolation: true`, `nodeIntegration: false` and now `sandbox: true`; main registers exactly one handler `ipcMain.handle('ping', () => 'pong')` in `registerIpcHandlers()` before `createWindow()`; preload exposes only `window.api.ping()` through `contextBridge`, typed `MillimApi` from `src/shared/types.ts`; `App.tsx` calls `window.api.ping()` in `useEffect` and renders the answer in `<p data-testid="ping-answer">`.
- Check: `npm run typecheck && npm test && npm run lint` -> all three exit 0 (vitest: 2 files / 4 tests). `npm run dev` (electron-vite, renderer on :5173) and `npx electron out/main/index.js` both render `document.body.innerText === "pong"`; `Object.keys(window.api) === ["ping"]`; `typeof window.require/process/module/ipcRenderer === "undefined"` in the renderer. Verified over CDP (`--remote-debugging-port`), because screen captures still only show the locked desktop session.
- `sandbox: true` works: the preload only needs `electron` (`contextBridge`, `ipcRenderer`) and electron-vite builds it as CJS with `externalizeDepsPlugin()`, so no Node builtin module is required in the sandboxed preload.
- New test `tests/types.test.ts` checks the shape of `window.api` without Electron: `expectTypeOf` assertions on `MillimApi`, its parameters and its `Promise<'pong'>` return type. They are enforced by `npm run typecheck` (tests/ is in `tsconfig.node.json`): temporarily changing `Pong` to `'ping'` produced `tests/types.test.ts(17,70): error TS2344` and the file was restored.
- Split (RULES.md 2 cap is 3 files, this task needed 5): 0.3a main process (window options + `ping` handler), 0.3b preload bridge + shared `MillimApi` type, 0.3c renderer call + type-shape test. Kept as one commit because the four sides only work together; `npm run dev` cannot show "pong" with a partial bridge.
- Next: 0.3 follow-up.

### 0.3 follow-up Drop the dummy test (2026-12-19)
- Done: deleted `tests/dummy.test.ts`; the vitest wiring is now proven by the real bridge test `tests/types.test.ts`.
- Check: `npm run typecheck && npm test && npm run lint` -> all three exit 0 (vitest: 1 file / 3 tests).
- Task-size policy confirmed by the human: the 3-file limit of RULES.md 2 is soft when one working slice genuinely needs more files (the reason stays recorded in the log entry); the ~150 changed-line cap is firm. Also confirmed: every `PROGRESS.md` edit ships in the commit it describes.
- Next: 0.4.

### 0.4 Verify setup files (2026-12-19)
- Done: verification only — `.gitignore` already covers `node_modules/`, `out/`, `dist/` (also `coverage/`, `*.log`, `.DS_Store`), and `PROGRESS.md` is current with every commit since `9900c55`. No code change was needed.
- Check: `git check-ignore -v` matches `node_modules/x` (line 1), `out/main/index.js` (line 2), `dist/x` (line 3); `git status --short` shows no untracked build output. `npm run typecheck && npm test && npm run lint` -> all three exit 0. Phase 0 is marked complete in `## Current status`.
- Next: 1.1.

### 1.1 Money helpers (2026-12-19)
- Done: `src/shared/money.ts` with `parseMoney(input): { ok: true; value: number } | { ok: false; error: string }`, `formatMillimes(value): string` and `divRoundHalfUp(numerator, denominator): number`; no float arithmetic on amounts (RULES.md 5), no Electron or database imports (RULES.md 8).
- `parseMoney` strips every whitespace (space, NBSP U+00A0, narrow NBSP U+202F), accepts comma or dot as the only decimal separator, and rejects empty text, negatives, letters, a second separator, a separator with no digits on either side, more than 3 decimals, and anything above `Number.MAX_SAFE_INTEGER`. `"12,500"`, `"12.5"`, `"1 234,5"` and `"150,000"` all land on 12 500 / 12 500 / 1 234 500 / 150 000 millimes, so the plan's table notation for 150 000 millimes and the French display agree; grouping like `"1,234.5"` is never accepted.
- `formatMillimes` uses a plain ASCII space (U+0020) as thousands separator, comma decimal, always 3 decimals, `" TND"` suffix, leading minus for negatives (`-5000` -> `-5,000 TND`), and throws `RangeError` for non-safe integers. `divRoundHalfUp` takes the quotient from `(numerator - remainder)`, an exact multiple of the denominator, and compares `remainder >= denominator - remainder` so half-up is exact and `2 * remainder` cannot overflow.
- Check: `npm run typecheck && npm test` -> both exit 0 (vitest: 2 files / 57 tests, 46 of them in `tests/money.test.ts`); `npm run lint` exits 0 with no problems. Negative proof: flipping `>=` to `>` in `divRoundHalfUp` failed the 5071,5 / 5→10 / 15→10 cases, and loosening the decimals bound and the sign test in `formatMillimes` failed `12,5000` and `0`; both were restored.
- Files: 3 (`src/shared/money.ts` 75 lines, `tests/money.test.ts` 92 lines, `PROGRESS.md`), 167 new lines, at the RULES.md 2 limit.
- Next: 1.2.

### 1.2 Tax rules data (2026-12-19)
- Done: `src/shared/tax-rules.ts` — `TaxRule<T>` (`id`, `label`, `value: T | null`, `source`, `verifiedByAccountant`, optional `note`), `vatRates` (1900 / 1300 / 700 basis points, source PwC), `stampDuty` and `withholding` as entries with `value: null`, plus `getVatRates()`, `isValidVatRate(bp)`, `listUnverifiedRules()`. Pure data, no Electron or database imports (RULES.md 22).
- Nothing was invented (RULES.md 4): only the three rates from `docs/PLAN.md` 29 carry a value. `stampDuty` and `withholding` keep `value: null` with `TODO(LEGAL)` in both `source` (`'TODO(LEGAL): no verified source yet'`) and `note`, because no verified source exists yet — the questions already in `docs/PLAN.md` 252-253 point at this task. Labels reuse the plan's own wording (`TVA 19 %`, `Timbre fiscal`, `Retenue à la source`).
- `listUnverifiedRules()` returns ids in declaration order and keeps an entry listed while `value === null`, so an unknown figure can never drop off the review list by being marked verified.
- Check: `npm run typecheck && npm test` -> both exit 0 (vitest: 3 files / 80 tests, 23 of them in `tests/tax-rules.test.ts`); `npm run lint` exits 0 with no problems. Negative proofs: `1900` -> `19` failed 5 tests (rate list, id table, `isValidVatRate`, worked-example VAT 64 030 -> 640); dropping `|| rule.value === null` from the filter failed the `stamp-duty` case. Both restored.
- Files: 3 (`src/shared/tax-rules.ts` 63 lines, `tests/tax-rules.test.ts` 113 lines, `PROGRESS.md`).
- Next: 1.3.

### 1.3 Invoice calculation (2026-12-19)
- Done: `src/shared/invoice-calc.ts` — `InvoiceLineInput`, `InvoiceTotals` and `calcInvoice(lines)` implementing steps 1-4 of `docs/PLAN.md` 105-112 (line total excl. VAT, grouping by rate, VAT per group, the three totals); `divRoundHalfUpBig(numerator, denominator): bigint` added to `src/shared/money.ts` because the line product does not fit a double. Pure logic, no Electron or database imports (RULES.md 22).
- Every product is BigInt: `quantityThousandths * unitPriceMillimes * (10000 - discountBp)` over `10000000n`, and `baseHt * rateBp` over `10000n`, each divided by the same half-up rule as `divRoundHalfUp`. Rounding happens once per group: two 50-millime lines at 19 % give 19, not 10 + 10 = 20. `999 x 9007199254740991 x 9000 / 10000000` is 8 098 372 849 937 625 exactly; the same product in floating point gives ...624, which is the test that pins BigInt.
- `vatGroups` has one entry per rate present, sorted by `rateBp` descending; `lines` keeps the input order so a caller can pair an entry with its input. Any result above `Number.MAX_SAFE_INTEGER` throws `RangeError` (`toSafeMillimes`, plus a guard on the group base sum). Validation throws `RangeError` naming the line and field (`calcInvoice: line 2: discountBp ...`) for: zero lines, `quantityThousandths` not a positive integer, `unitPriceMillimes` not a non-negative integer, `discountBp` not an integer in 0..10000, and any `vatRateBp` rejected by `isValidVatRate` of task 1.2 (so 19 and 0 are refused, not treated as 19 % and 0 %).
- Stamp duty and withholding are deliberately absent from `InvoiceTotals`: `stampDuty.value` and `withholding.value` are still `null` in `src/shared/tax-rules.ts`, so applying them would invent a rule (RULES.md 4). The open questions below stay open for the accountant.
- Check: `npm run typecheck && npm test` -> both exit 0 (vitest: 4 files / 122 tests, 33 of them in `tests/invoice-calc.test.ts`, test case 1 of `docs/PLAN.md` 114-128 exact: 300 000 / 72 450 / 36 999, 64 030 + 5 072, 409 449 / 69 102 / 478 551); `npm run lint` exits 0 with no problems. Negative proofs: flipping the group sort to `a.rateBp - b.rateBp` failed 3 tests; `LINE_DENOMINATOR` `10000000n` -> `1000000n` failed 10; `>=` -> `>` in `divRoundHalfUpBig` failed 6, on the exact halves only (5072 -> 5071, 6167 -> 6166, totalVat 69102 -> 69101). All three restored byte-identical (`cmp` clean) and the suite was green again.
- Files: 5 (`src/shared/invoice-calc.ts` 125 lines, `tests/invoice-calc.test.ts` 154 lines, `src/shared/money.ts` +17, `tests/money.test.ts` +22 for the direct `divRoundHalfUpBig` tests required by RULES.md 22, `PROGRESS.md`), 318 new code lines. Over the ~150-line cap of RULES.md 12 and over the soft 3-file limit: the human's 1.3 brief asked for the calculation, its `divRoundHalfUpBig` export and at least 15 tests in the same task, and RULES.md 22 requires every function to be tested. No file outside that list was touched.
- Next: 1.4.

### 1.4 Tax id validation (2026-12-19)
- Done: `src/shared/tax-id.ts` — `TaxIdParseResult` and `parseTaxId(input)`, which validates the shape of a Tunisian matricule fiscal and reports its category letter and `vatRegistered`. Pure logic, no Electron or database imports (RULES.md 22), validation by hand (zod is not installed).
- Accepted shape: a run of 6 or 7 digits, one key letter, one category letter (A, B, D, P, N), one legal-form letter, exactly 3 establishment digits. Input is trimmed, uppercased, and separators are ignored, so `"430900X A/M/000"`, `"430900X/A/M/000"`, `"430900x a / m / 000"` and `"430900XAM000"` all give `normalized: "430900X/A/M/000"`. Returns `{ ok: false; error }` with the offending text for: empty or whitespace-only input, any character outside digits/letters/spaces/slashes, a digit run of other lengths (5, 8, or a letter breaking it), a missing key or legal-form letter, a category letter outside A/B/D/P/N, and an establishment of 0, 2, 4 digits or containing a letter.
- `vatRegistered` comes from one table, `VAT_BY_CATEGORY` (`src/shared/tax-id.ts:33`): A, B, D, P true, N false. `parseTaxId` never mutates anything and re-parsing its own `normalized` gives the same record.
- No control-key (clé) arithmetic is verified: no source in `docs/PLAN.md` gives the algorithm, and inventing one is forbidden (RULES.md 4). Three `TODO(LEGAL)` comments mark what is unconfirmed: the digit count (6 or 7, line 61), the allowed key/legal-form letters (line 85) and what each category letter means (line 30).
- Check: `npm run typecheck && npm test` -> both exit 0 (vitest: 5 files / 162 tests, 39 of them in `tests/tax-id.test.ts`, including the five valid examples supplied by the human and 17 rejected inputs); `npm run lint` exits 0 with no problems. Negative proofs: `N: false` -> `N: true` failed 2 tests; `^\d{3}$` -> `^\d{2,3}$` on the establishment failed 1; accepting 1-8 digits failed 3; dropping the slashes from `normalized` failed 15; removing `toUpperCase()` failed 3. All restored byte-identical (`cmp` clean), suite green again.
- Files: 3 (`src/shared/tax-id.ts` 107 lines, `tests/tax-id.test.ts` 143 lines, `PROGRESS.md`), 250 new lines. Over the ~150-line cap of RULES.md 12 because the task's own check (`docs/PLAN.md` 150) is "tests with valid and invalid examples supplied by the human" and RULES.md 22 requires every function to be tested; no file outside that list was touched.
- Next: 1.5.

### 1.4b Tax id 13-character form (2026-12-19)
- Done: `src/shared/tax-id.ts` and `tests/tax-id.test.ts` rewritten to the 13-character matricule (7 digits + key letter + VAT code letter + category code letter + 3-digit establishment); no other file needed a change because nothing outside those two files imports `parseTaxId`.
- Renamed fields: `category` -> `vatCode`, `formLetter` -> `categoryCode`. `VAT_BY_CATEGORY` is now `VAT_BY_CODE` (line 42) with the meanings supplied by the human: A subject to VAT, B by option, P partial, D partial by option, N not subject; `vatRegistered` is true for A, B, D, P and false for N.
- `CATEGORY_CODES` (line 49) restricts the category code letter to M (company), C (trader or industrialist), P (liberal profession), N (employer not subject) and E (secondary establishment). `Z` and `X` are now rejected as category codes, and `E` is rejected as a VAT code.
- Digits: still accepted as 6 or 7 as written, but a 6-digit number is completed with a leading 0, so `normalized` always shows 7 digits — `"430900X A/M/000"` gives `"0430900X/A/M/000"`, while `"1234567X/A/M/000"` stays unpadded. New result fields: `digits` (always 7), `compact` (13 characters, no separators, e.g. `"0430900XAM000"`), `short` (8 characters, digits + key letter, e.g. `"0430900X"`), `isHeadOffice` (`true` for establishment `000`, false for `001`, `021`, `999`).
- Key letter unchanged: any single A-Z. A `TODO(LEGAL)` comment (line 89) records that the letters I, O and U are reportedly never used, and it is not restricted until that is confirmed. Control-key arithmetic is still not verified (RULES.md 14).
- Check: `npm run typecheck && npm test` -> both exit 0 (vitest: 5 files / 178 tests, 56 of them in `tests/tax-id.test.ts`); `npm run lint` exits 0 with no problems. Negative proofs: dropping the 6-digit padding failed 15 tests; adding `Z: 'unknown'` to `CATEGORY_CODES` failed 3; inverting `isHeadOffice` failed 9; dropping the key letter from `short` failed 8. All restored byte-identical (`cmp` clean), suite green again.
- Files: 3 (`src/shared/tax-id.ts` 134 lines, `tests/tax-id.test.ts` 200 lines, `PROGRESS.md`), 141 changed code lines (107 -> 134 and 143 -> 200). Inside the ~150-line cap of RULES.md 12 and the 3-file limit.
- Next: 1.5.

### 1.5 Mandatory mentions check (2026-12-19)
- Done: `src/shared/mandatory-mentions.ts` — `DraftInvoice`, `MissingMention`, `MandatoryMentionsOptions` and `checkMandatoryMentions(draft, options)`, which returns every Article 18 problem of a draft at once in one order (header, supplier, client, lines) and `[]` when nothing is missing. Pure logic, no Electron or database imports (RULES.md 22); it imports only `./tax-rules` and `./tax-id`.
- Codes and their `field`: `OPERATION_DATE` / `operationDate`, `INVOICE_NUMBER` / `invoiceNumber`, `SUPPLIER_TAX_ID`, `SUPPLIER_TAX_ID_INVALID` and `SUPPLIER_NOT_VAT_REGISTERED` all on `supplier.taxId`, `CLIENT_NAME`, `CLIENT_ADDRESS`, `CLIENT_TAX_ID` and `CLIENT_TAX_ID_INVALID` on the client fields, `NO_LINES` / `lines`, then `LINE_DESCRIPTION` / `lines[i].description`, `LINE_UNIT_PRICE` / `lines[i].unitPriceMillimes` and `LINE_VAT_RATE` / `lines[i].vatRateBp`. Messages are short English sentences; translations come later.
- `INVOICE_NUMBER` is required only when `options.requireNumber === true`, because numbers are assigned at issue time (RULES.md 27); `issueInvoice()` (task 2.4) will pass it. `SUPPLIER_NOT_VAT_REGISTERED` lands on `supplier.taxId` so every supplier problem points at one field in the UI.
- `OPERATION_DATE` needs `YYYY-MM-DD` and a `Date.UTC` round-trip, so `2026-02-30` and `2026-13-01` are rejected while `2024-02-29` passes. A text mention exists only when the field is neither `undefined` nor spaces (`hasText`, which also narrows for `parseTaxId`). A unit price must be a non-negative integer of millimes: 0 passes, `-1`, `12.5` and `undefined` fail. `LINE_VAT_RATE` is checked only under `vatRegime: 'real'`, through `isValidVatRate`; `CLIENT_TAX_ID` is required only for `type: 'company'`; a tax ID that is present is parsed for `company` and `individual`, and a foreign client's non-empty text is kept unparsed.
- Check: `npm run typecheck && npm test` -> both exit 0 (vitest: 6 files / 223 tests, 45 of them in `tests/mandatory-mentions.test.ts`, 38 `it` and `it.each` blocks); `npm run lint` exits 0 with no problems. Negative proofs: dropping `value >= 0` from `isIntegerMillimes` failed 2 tests; `client.type === 'company'` -> `!== 'foreign'` failed 1; deleting the `Date.UTC` round-trip from `isCalendarDate` failed 1; making the invoice number always required failed 2; checking the VAT rate even for a flat-rate supplier failed 2. All restored byte-identical (`cmp` clean), suite green again.
- Files: 3 (`src/shared/mandatory-mentions.ts` 200 lines, `tests/mandatory-mentions.test.ts` 275 lines, `PROGRESS.md`), 475 new lines. Over the ~150-line cap of RULES.md 12 because the task's own check (`docs/PLAN.md` 151) is "one test per mention from the legal table", the brief asked for at least 22 tests, and RULES.md 22 requires every exported function to be tested. No file outside that list was touched.
- Next: Gate 1 — human review of the calculations against two real invoices (`docs/PLAN.md` 152).

### 2.1 Database schema and migrations (2026-12-19)
- Done: `migrations/001_init.sql` — eight tables (`company`, `client`, `product`, `invoice`, `invoice_line`, `invoice_vat_group`, `sequence`, `setting`) with the CHECK constraints of `docs/PLAN.md` 159-166, `UNIQUE (kind, year, number)` so drafts keep `year`/`number` NULL, `ON DELETE CASCADE` on `invoice_line.invoice_id` and `invoice_vat_group.invoice_id`, `json_valid` as a table constraint on both snapshot columns, and every monetary column documented as integer millimes (VAT rates as basis points, quantities as thousandths, dates `YYYY-MM-DD`, timestamps ISO-8601 UTC).
- Done: `src/main/db.ts` — `openDatabase(file, migrationsDir)`, `applyMigrations(db, migrationsDir)`, `appliedMigrations(db)`, `CURRENT_SCHEMA_VERSION`. `applyMigrations` turns on `PRAGMA foreign_keys = ON`, creates `schema_migrations (id INTEGER PRIMARY KEY, filename TEXT NOT NULL, applied_at TEXT NOT NULL)` if missing, then runs each unapplied `NNN_name.sql` in filename order inside its own transaction, recording id + filename + `new Date().toISOString()`. It refuses two files with the same numeric prefix (`Duplicate migration id 1: 001_a.sql and 001_b.sql`) and refuses a new file whose id is not above the highest applied id, so a migration can never be reordered after release. `PRAGMA foreign_keys` is set in code, never in the migration file (it is per connection).
- Nullable on purpose: `invoice.year`, `invoice.number` (drafts), `issue_date`, `due_date`, `payment_method`, `stamp_duty`, `withholding`, `net_to_pay`, `client.tax_id/address/phone/email/contact_name/note`, `product.category_code/unit`, and every optional `invoice_line` field. No sign CHECK on `invoice.total_ttc` etc. because credit notes store negative totals (task 2.5) — RULES.md 10 forbids inventing that rule, so it is stated here instead.
- Check: `npm run typecheck && npm test` -> both exit 0 (vitest: 7 files / 249 tests, 26 of them in `tests/db.test.ts`); `npm run lint` exits 0 with no problems. Negative proofs: deleting the `UNIQUE (kind, year, number)` line failed 1; `ON DELETE CASCADE` -> plain `REFERENCES` failed 2; `snapshot TEXT NOT NULL` -> nullable failed 1; `PRIMARY KEY (invoice_id, rate_bp)` -> `(invoice_id)` failed 1; removing the `if (id <= highestApplied) throw` guard failed 1; dropping `db.pragma('foreign_keys = ON')` failed 1. All restored byte-identical (`cmp` clean), suite green again.
- Idempotency is proven by reopening a real file in `fs.mkdtempSync`: first `openDatabase` applies `001_init.sql`, `close()`, then reopening the same path applies `[]` and still holds exactly one `schema_migrations` row, plus a seeded-company test that survives close/reopen. An earlier version used `file:name?mode=memory&cache=shared` URIs; better-sqlite3 does not set `SQLITE_OPEN_URI`, so such a string is opened as a literal file name on disk — that probe produced junk files in the repository root (deleted) and a false pass, so it was dropped.
- Dependencies added with the human's approval: `better-sqlite3` 13.2.0 (runtime), `@electron/rebuild` 4.2.1 and `@types/better-sqlite3` 9.6.0 (dev). Scripts added: `pretest: npm rebuild better-sqlite3` (exits 0, reinstalls the shipped N-API prebuild) and `predev: electron-rebuild -f -w better-sqlite3`. `npm test` and `npm run dev` were run alternating; `npm test` passes every time, `npm run dev` fails in `predev` — see `## Blocked tasks`.
- Files: 5 (`migrations/001_init.sql` 106 lines, `src/main/db.ts` 86 lines, `tests/db.test.ts` 415 lines, `package.json` +2, `PROGRESS.md`), ~609 new lines. Over the ~150-line cap of RULES.md 12 and over the soft 3-file limit because the task is one schema plus its own verification and RULES.md 22 requires every exported function to be tested; `package.json` had to change for the native-module scripts. No file outside that list was touched (`src/main/index.ts` is unchanged; the database is not opened by the app yet — that is task 2.2).
- Next: 2.2 (repositories), but `npm run dev` is blocked until the toolchain question above is answered.

## Open questions for the human

Write each `TODO(LEGAL)` or blocking question here, with the file and line where it appears.

- `docs/PLAN.md` now exists and provides the legal section. The question is resolved.
- `TODO(LEGAL)`: stamp duty (timbre fiscal) — current amount and the exact conditions under which it applies (`src/shared/tax-rules.ts:33`, `stampDuty.value` is `null`).
- `TODO(LEGAL)`: withholding at source — current rates, thresholds and which clients are withholding agents (`src/shared/tax-rules.ts:42`, `withholding.value` is `null`).
- `TODO(LEGAL)`: which verified source should `source` carry for `stampDuty` and `withholding`? They currently hold the placeholder `'TODO(LEGAL): no verified source yet'` (`src/shared/tax-rules.ts:19`) rather than an unverified URL.
- Are the three VAT rates confirmed for invoices issued now (the 7 % group change in the 2027 Finance Law was not final when checked, `docs/PLAN.md` 29)? Setting `verifiedByAccountant: true` on `vat-19` / `vat-13` / `vat-7` makes `listUnverifiedRules()` shorter, so it needs a human answer.
- Resolved by the human in 1.4b: the matricule fiscal is 13 characters (7 digits + key letter + VAT code letter + category code letter + 3-digit establishment number) and an old 6-digit number is completed with a leading 0, which `parseTaxId` does at `src/shared/tax-id.ts:85`.
- Resolved by the human in 1.4b: the VAT code letters are A subject to VAT, B by option, P partial, D partial by option, N not subject; that is `VAT_BY_CODE` at `src/shared/tax-id.ts:42` and it drives `vatRegistered`, which phase 4 will use for the e-invoicing scope.
- `TODO(LEGAL)`: confirm the category code list M, C, P, N, E and their meanings (M company, C trader or industrialist, P liberal profession, N employer not subject, E secondary establishment) — `src/shared/tax-id.ts:47`, table at line 49.
- `TODO(LEGAL)`: are the key letters I, O and U really never used, and are the other A-Z letters all legal? `src/shared/tax-id.ts:89` accepts any single A-Z. The control-key (clé) algorithm is still undocumented in `docs/PLAN.md`, so no check digit is computed.
- `TODO(LEGAL)`: the suspended VAT amount (TVA suspendue) is a mandatory mention "when applicable" (`docs/PLAN.md` 25), but nothing states what makes it applicable or where it would be stored, so `checkMandatoryMentions` does not check it at all (`src/shared/mandatory-mentions.ts:8`).
- `TODO(LEGAL)`: the client matricule is required only when the client is subject to the tax-existence declaration, and service providers and retailers have exceptions (`docs/PLAN.md` 20). Which client types must carry one? Only `client.type === 'company'` is required for now (`src/shared/mandatory-mentions.ts:133`); `individual` and `foreign` clients pass without a tax ID.
- `TODO(LEGAL)`: what identification, if any, must a foreign client carry on the invoice? Any non-empty text is accepted without parsing (`src/shared/mandatory-mentions.ts:144`).
- `TODO(LEGAL)`: for a flat-rate supplier no VAT rate is checked per line (`src/shared/mandatory-mentions.ts:195`). `docs/PLAN.md` 24 lists "VAT rate and VAT amount" as required mentions without saying what replaces them on a flat-rate invoice.
- Gate 1 status: the human approved starting phase 2 without two real invoices, so the phase 1 calculations are accepted **provisionally**. A check against real invoices from the accountant is still REQUIRED before phase 5 (documents and output): until then `150 000 / 40 000 / 75 000 millime` and the withholding example are values from `docs/PLAN.md` 114-128 and 240-241, not measurements from a real invoice (recorded at `src/shared/tax-rules.ts:33` and `:42`, which still carry `value: null`).

## Blocked tasks

If a check failed twice, write the task number, the error and what was tried.

- 2.1 — `npm run dev` cannot start. `predev` runs `electron-rebuild -f -w better-sqlite3`, which ends with `Error: not found: make` (node-gyp), then `✖ Rebuild Failed / An unhandled error occurred inside electron-rebuild / node-gyp failed to rebuild '/home/bilelameur/Projects/millim/node_modules/better-sqlite3'`, exit 255. Tried: `rpm -q gcc make gcc-c++` (none installed) and `ls /usr/bin` for gcc/cc/clang/c++/g++/make (empty); `npm rebuild better-sqlite3` exits 0 and the whole suite passes in plain Node, because 13.2.0 ships N-API prebuilds (`node_modules/better-sqlite3/prebuilds/linux-x64.node`) — but `electron-rebuild` still calls node-gyp, which needs a C++ toolchain. Needs a human decision: install `gcc`, `gcc-c++` and `make` (`sudo dnf install @development-tools`), or approve removing the `predev` script and relying on the N-API prebuild.