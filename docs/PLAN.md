# Plan: Tunisian invoicing desktop app (Electron)

Date: 2026-12-19

## How to use this plan

This plan splits the app into 9 phases of small tasks, each with a check the agent can run itself. Every decision (stack, folders, formulas) is already made below. The working rules are in `RULES.md`; progress is tracked in `PROGRESS.md`.

## Legal requirements (as of 19 Dec 2026)

A compliant Tunisian invoice needs the Article 18 mentions of the VAT Code today, and from 2026 many service providers must also issue it electronically through El Fatoora. The app ships first as a compliant PDF invoicing tool, with e-invoicing built in the last phase.

**Mandatory mentions** (Article 18 II, VAT Code). Sources: [Tuniscope, 23 Jan 2026](https://www.tuniscope.com/article/423074/business/economie/facturation-electronique-132422), [Copeps](https://copeps.fr/actualites/non-assujetti-a-la-tva-tunisie/).

| Field on the invoice | Rule |
| --- | --- |
| Date of the operation | Required |
| Invoice number | Required, unique |
| Client name and full address | Required |
| Client tax ID (matricule fiscal) | Required when the client is subject to the tax-existence declaration; service providers and retailers have exceptions |
| Supplier tax ID | Required; for a VAT-registered supplier it ends with a category letter A, P, B or D (example format `1234567X/A/M/000`) |
| Description of goods or services | Required |
| Unit price excluding VAT | Required |
| VAT rate and VAT amount | Required, per rate |
| Suspended VAT amount | When applicable |

An invoice without these mentions can be rejected for VAT deduction. A fine of 250 to 10,000 TND applies for missing mandatory mentions ([Tunisie Numérique](https://www.tunisienumerique.com/tunisie-extension-de-la-facturation-electronique-aux-prestations-de-services/)).

**VAT rates.** Standard 19%, reduced 13% and 7% for designated operations ([PwC](https://taxsummaries.pwc.com/Tunisia/Corporate/Other-taxes)). The 2027 Finance Law adopted by parliament in December 2026 sets 7% for lawyers, bailiffs and notaries ([Webdo, 11 Dec 2026](https://www.webdo.tn/fr/actualite/national/loi-de-finances-2027-tva-premier-logement-energie-solaire-les-principaux-changements-fiscaux/408539/)); this was not yet final when checked. The app therefore keeps rates in an editable table, never in code.

**Electronic invoicing.** Article 53 of the 2026 Finance Law extends mandatory e-invoicing to services from 1 January 2026, for VAT-registered businesses outside the flat-rate regime that have joined the Tunisie TradeNet (TTN) network ([KPMG](https://kpmg.com/us/en/taxnewsflash/news/2026/01/tunisia-expanded-e-invoicing-mandate-services-goods.html), [Idaraty](https://www.idaraty.tn/fr/procedures/adhesion-au-systeme-de-facturation-electronique)). An electronic invoice carries the same mentions as a paper one, plus:

- the issuer's electronic signature
- a unique identifier
- a signed QR code
- TTN's own signature confirming registration

The format is TEIF (XML), sent through the El Fatoora platform. Sources disagree on whether the fines for non-compliance are already enforced, so treat enforcement as uncertain.

A paper or PDF invoice stays valid for businesses outside the e-invoicing scope (for example flat-rate taxpayers), so phases 1 to 8 deliver real value even before El Fatoora.

## Fixed technical decisions

The agent must not choose its own stack. Everything runs offline on one machine, with a local SQLite database.

| Concern | Decision |
| --- | --- |
| Scaffold | `electron-vite` template, TypeScript strict mode |
| UI | React with plain CSS modules; no UI framework |
| Database | SQLite through `better-sqlite3`, SQL migrations as numbered `.sql` files |
| Validation | `zod` for every form and every IPC payload |
| PDF | HTML invoice template rendered with Electron `webContents.printToPDF` |
| QR code | `qrcode` package |
| Languages | French first, Arabic second (right-to-left); strings in `src/renderer/i18n/fr.json` and `ar.json` |
| Tests | `vitest` for all business logic |
| Packaging | `electron-builder`, Windows installer first |
| Security | `contextIsolation: true`, `nodeIntegration: false`, all main-process calls through a typed preload API |

Folder layout to create in task 0.1:

```
RULES.md
PROGRESS.md
docs/
  PLAN.md
  teif/          (later, for phase 9)
src/
  main/        Electron main process: window, IPC handlers, database, PDF
  preload/     typed bridge exposed to the UI
  renderer/    React screens, i18n, styles
  shared/      pure TypeScript used by both: money.ts, tax-rules.ts, invoice-calc.ts, schemas.ts
migrations/    001_init.sql, 002_...
tests/         vitest files mirroring shared/
```

Key design rules:

- **Business logic lives in `src/shared`** as pure functions with no Electron or database imports. A weak agent can test these in isolation, which is where legal correctness is decided.
- **Issued invoices are immutable.** An invoice moves from `draft` to `issued`; after that it is never edited or deleted. A mistake is fixed with a credit note (avoir) linked to the original.
- **Numbering is sequential and gapless** per year and per document type, assigned only at the moment of issue.
- **Tax rules are data**, in `tax-rules.ts`: the VAT rates, the stamp duty amount, withholding thresholds and rates. Each entry has a `source` and a `verifiedByAccountant` flag set to `false` until the human confirms it.

## Data model

Seven tables cover phases 1 to 7. Amounts are integers in millimes; rates are stored in basis points (19% = 1900) so no decimals exist anywhere.

| Table | Main fields |
| --- | --- |
| `company` (one row) | legal name, matricule fiscal, category letter, address, phone, email, RIB, logo path, VAT regime (`real` or `flat_rate`), currency `TND` |
| `client` | name, type (`company`, `individual`, `foreign`), matricule fiscal or CIN or foreign ID, address, email, phone |
| `product` | label, unit, unit price (millimes, excl. VAT), VAT rate (basis points) |
| `invoice` | status (`draft`, `issued`, `cancelled_by_credit_note`), kind (`invoice`, `credit_note`), number, year, issue date, operation date, client id, snapshot of company and client data at issue time, totals, stamp duty, withholding, net to pay, payment method, due date, linked invoice id for credit notes |
| `invoice_line` | invoice id, position, description, quantity (thousandths), unit price, discount (basis points), VAT rate (basis points), line total excl. VAT |
| `sequence` | document kind, year, last number used |
| `setting` | key and value, for tax rules overrides and the invoice number format |

Why the snapshot: once an invoice is issued, later changes to a client's address or the company's details must not change the invoice. Copy those fields into the invoice at the moment of issue.

Suggested number format: `2026/0001`, configurable in `setting`.

## Calculation rules with a worked example

The agent writes `src/shared/invoice-calc.ts` as pure functions and proves them with the test case below before building any screen.

Steps, in this order:

1. Line total excl. VAT = quantity × unit price × (1 − discount), rounded half up to the millime.
2. Group the lines by VAT rate and add up each group's line totals.
3. VAT of a group = group total excl. VAT × rate, rounded half up to the millime. Rounding happens once per rate group, not per line.
4. Total excl. VAT = sum of groups. Total VAT = sum of group VATs. Total incl. VAT = the two added.
5. Add the stamp duty (timbre fiscal) if the tax rules say it applies.
6. Subtract any withholding (retenue à la source) if the client is a withholding agent and the rules say it applies. Net to pay = total incl. VAT + stamp duty − withholding.

Test case 1 (must pass exactly, values in millimes):

| Line | Qty | Unit price | Discount | VAT rate | Total excl. VAT |
| --- | --- | --- | --- | --- | --- |
| A | 2 | 150,000 | 0% | 19% | 300,000 |
| B | 1 | 80,500 | 10% | 7% | 72,450 |
| C | 3 | 12,333 | 0% | 19% | 36,999 |

| Result | Millimes | In TND |
| --- | --- | --- |
| Group 19%: base 336,999, VAT | 64,030 | 64.030 |
| Group 7%: base 72,450, VAT | 5,072 | 5.072 |
| Total excl. VAT | 409,449 | 409.449 |
| Total VAT | 69,102 | 69.102 |
| Total incl. VAT | 478,551 | 478.551 |

The agent should add edge-case tests: zero lines (refuse to issue), quantity 0.5, a 100% discount, a client with a foreign ID, and a half-millime rounding case (the 7% group above, 5,071.5 rounds up to 5,072).

The amount-in-words line ("arrêtée la présente facture à la somme de…") is common on Tunisian invoices; implement it in French with a `numberToFrenchWords(millimes)` function and tests, as a nice-to-have in phase 6.

## Phased build plan

Phases run in order. Each task names its check. **Gate** = the agent stops and the human reviews before the next phase.

### Phase 0: Project setup

- **0.1** Scaffold with `electron-vite` (React + TypeScript), create the folder layout above. Check: `npm run dev` opens an empty window.
- **0.2** Add scripts `typecheck`, `test`, `lint`, plus one dummy vitest test. Check: `npm run typecheck && npm test` passes.
- **0.3** Set the security options (context isolation on, node integration off) and a preload file exposing one `ping()` call. Check: the UI shows the answer of `ping()` from the main process.
- **0.4** Make sure `PROGRESS.md` and a `.gitignore` exist; first commit.

### Phase 1: Pure business logic (no UI, no database)

- **1.1** `money.ts`: parse `"12,500"` or `"12.5"` to 12500 millimes, format back as `12,500 TND`, reject negatives and more than 3 decimals. Check: 10 or more unit tests.
- **1.2** `tax-rules.ts`: VAT rates 19, 13 and 7% as basis points, stamp duty and withholding as configurable entries with `source` and `verifiedByAccountant: false`. Check: test that unverified rules are listed by a `listUnverifiedRules()` function.
- **1.3** `invoice-calc.ts` following the calculation rules. Check: test case 1 passes exactly, plus the edge cases.
- **1.4** `tax-id.ts`: validate the format of a Tunisian matricule fiscal and detect the category letter. Check: tests with valid and invalid examples supplied by the human (see open points).
- **1.5** `mandatory-mentions.ts`: a function that takes a draft invoice and returns the list of missing Article 18 mentions. Check: one test per mention from the legal table.
- **Gate 1:** human reviews the calculations against two real invoices from their accountant.

### Phase 2: Database and services

- **2.1** Migration `001_init.sql` for the seven tables and a small `db.ts` that runs pending migrations. Check: a test opens an in-memory database and finds all tables.
- **2.2** Repositories for company, client and product (create, read, update, list). Check: tests on an in-memory database.
- **2.3** Sequence service that hands out the next number inside a transaction. Check: 100 issued invoices give numbers 1 to 100 with no gap, and a failed issue does not consume a number.
- **2.4** `issueInvoice()`: runs the mandatory-mentions check, copies company and client data into the invoice, assigns the number, locks it. Check: updating or deleting an issued invoice throws; a draft with a missing mention cannot be issued.
- **2.5** `createCreditNote(originalId)`: copies the lines with negative amounts, links to the original, takes the next credit note number. Check: totals of invoice plus credit note equal zero.
- **Gate 2:** human reviews the schema and the issue rules.

### Phase 3: Application shell

- **3.1** Typed IPC layer: one file lists every channel with its zod schema; the preload exposes only those. Check: a call with a wrong payload is rejected.
- **3.2** Layout with sidebar (Invoices, Clients, Products, Settings), routing, French and Arabic strings with a language switch that flips the text direction. Check: the Arabic screen is right-to-left.
- **3.3** Settings screen for the company profile with live validation of the matricule fiscal. Check: invalid ID shows an error and cannot be saved.

### Phase 4: Clients and products

- **4.1** Client list with search, create and edit form (company, individual, foreign). Check: required fields enforced by the same zod schema as the database layer.
- **4.2** Product list and form with a VAT rate dropdown fed from `tax-rules.ts`. Check: cannot choose a rate that is not in the table.

### Phase 5: Invoice editor

- **5.1** New invoice form: client picker, dates, payment method, line table with add and remove. Check: totals under the table come from `invoice-calc.ts`, never recomputed in the UI.
- **5.2** Save as draft and reopen drafts. Check: close and reopen the app, the draft is intact.
- **5.3** "Issue" button: shows the list of missing mentions if any, otherwise asks for confirmation and issues. Check: after issue the form is read-only.
- **5.4** Totals grouped by VAT rate, stamp duty and withholding lines shown only when the rules apply.

### Phase 6: PDF output

- **6.1** HTML template with every legal mention, VAT table by rate, logo, bank details, payment terms and amount in words. Check: a unit test renders the template for test case 1 and asserts that each mandatory mention appears.
- **6.2** Export to PDF with `printToPDF`, file name `Facture-2026-0001.pdf`, saved to a folder the user picks. Check: open the PDF and compare to the preview.
- **6.3** Add a clear "Duplicata" or "Copie" watermark option for reprints.
- **Gate 6:** human and accountant compare the PDF with the legal table.

### Phase 7: Daily-use features

- **7.1** Invoice list with filters (year, client, status, unpaid) and a button to mark an invoice as paid.
- **7.2** Credit note creation from an issued invoice, with its own PDF.
- **7.3** Monthly VAT summary: base and VAT per rate for issued documents, exportable to CSV for the accountant.
- **7.4** Database backup and restore to a user-chosen file. Check: restore on a clean install shows the same invoices.

### Phase 8: Packaging and quality

- **8.1** `electron-builder` Windows installer, app icon, database stored in the user data folder.
- **8.2** Migration test: an old database file upgrades without data loss.
- **8.3** Manual QA checklist in `QA.md`: first run, create client, issue, PDF, credit note, backup, restore, Arabic mode.
- **Gate 8:** human installs on a clean machine and issues a real test invoice.

## Phase 9: E-invoicing with El Fatoora (TEIF)

This phase needs official documents and a certificate, so the weak agent must not start it from memory. A wrong TEIF file is worse than none. Start it only after the human has completed the prerequisites.

**Human prerequisites (not for the agent):**

- Register the business on the TTN El Fatoora platform and file the adhesion request.
- Obtain a qualified electronic signature certificate from an accredited provider (ANCE-recognised, for example TunTrust) and register it on the platform.
- Download from TTN the TEIF technical specification, the sample XML files and access to the test environment, and put them in a `docs/teif/` folder in the project.

**Agent tasks, each checked against the files in `docs/teif/`:**

- **9.1** Add the client identifier type to the data model (the TTN file spec lists matricule fiscal, national ID card, residence card and foreign identifier). Check: migration test.
- **9.2** `teif.ts`: build the TEIF XML from an issued invoice. Check: the output for TTN's sample data is identical to TTN's sample file, and validates against their schema if one is provided.
- **9.3** Electronic signature of the XML using the certificate, exactly as the spec describes. Check: TTN's test environment accepts the file.
- **9.4** Unique identifier and signed QR code printed on the PDF as the spec requires. Check: the QR payload matches the spec on the sample.
- **9.5** Submission to El Fatoora (test environment first): store the status and the TTN response on the invoice, show failures in the UI, retry later when offline. Check: an accepted test invoice shows status `accepted` with TTN's reference.
- **9.6** Archiving: keep the signed XML and the proof of transmission with the invoice, and block deletion. The retention period must be confirmed (one source says 10 years; check the official text).

Until phase 9 is finished, businesses inside the mandatory scope cannot rely on the app alone, because a PDF is not a valid electronic invoice for them. Say so on the first-run screen.

## Prompt templates and open points

Session start prompt, pasted once at the beginning of each session:

```
You are building an Electron desktop app (TypeScript, React, SQLite) that creates
invoices following Tunisian law. Read RULES.md, PROGRESS.md and docs/PLAN.md first.
Rules: one task at a time; at most 150 changed lines; only the libraries in the plan;
money is integer millimes; never invent legal rules (write TODO(LEGAL) and stop);
after each task run `npm run typecheck && npm test`, commit, update PROGRESS.md.
Stop at every gate. If a check fails twice, stop and report.
```

Per-task prompt, filled in by the human or a script:

```
Task <number>: <title from the plan>.
Files you may touch: <list>.
Done when: <the Check from the plan>.
Do not change anything else. Show me the diff summary and the test output when finished.
```

### Open points to settle with an accountant

The agent must not guess these. Each one becomes a `TODO(LEGAL)` or an unverified entry in `tax-rules.ts` until answered.

| # | Question | Needed by |
| --- | --- | --- |
| 1 | Is the business in the e-invoicing scope (VAT real regime, services or goods, joined TTN)? | Phase 9, and the first-run warning |
| 2 | Stamp duty (timbre fiscal) on invoices: current amount and when it applies | Task 1.2 |
| 3 | Withholding at source: current rates, thresholds and which clients are withholding agents | Task 1.2 |
| 4 | Rounding: per VAT rate group (the plan) or per line | Task 1.3 |
| 5 | Exact matricule fiscal format, with 3 real anonymised examples | Task 1.4 |
| 6 | Final 2027 VAT changes once the Finance Law is published | Task 1.2 update |
| 7 | Invoices to foreign clients, exports, suspended VAT, foreign currency | After phase 6 |
| 8 | Legal archiving period for invoices and e-invoice proofs | Task 9.6 |
| 9 | Any official constraint on the invoice numbering format | Task 2.3 |

This plan is a technical plan based on public sources, not tax advice; have the compliance of the generated invoices confirmed by a chartered accountant before real use.
