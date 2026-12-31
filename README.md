# Millim

Offline desktop invoicing for Tunisian businesses. Millim creates invoices, credit notes and
delivery notes that carry the mentions required by Article 18 of the Tunisian VAT Code,
computes VAT, stamp duty and withholding at source in exact millimes, and prints them as PDF.
It runs on one Windows (or Linux) computer, with no account, no server and no internet
connection; all data stays in a single SQLite file on that computer.

The interface is available in French and Arabic (right to left). Printed documents are in
French.

> [!WARNING]
> Millim is not yet validated for real use. The calculations have not been compared with real
> invoices from an accountant, several legal choices are pending confirmation (see
> [Legal status](#legal-status)), and electronic invoicing through El Fatoora (TTN) is **not**
> supported. Businesses that must issue e-invoices cannot rely on Millim alone.

## Contents

- [Features](#features)
- [Installation](#installation)
- [Getting started](#getting-started)
- [Your data and backups](#your-data-and-backups)
- [Legal status](#legal-status)
- [Development](#development)
- [Building the installers](#building-the-installers)
- [Project structure](#project-structure)
- [Documentation](#documentation)

## Features

**Documents**

- **Invoices** numbered per year when saved (`2026/0001`, `2026/0002`, …); they stay editable
  and deletable. Deleting the latest number of a year gives it back; deleting an older one
  leaves a gap, and the app warns before it.
- **Credit notes** (`AV-2026/0001`) cancel an invoice exactly, amounts negated; the cancelled
  invoice is locked while its credit note exists.
- **Delivery notes** (`BL-2026/0001`): saving an invoice creates its delivery note, and
  creating a delivery note creates its invoice. The note lists the goods and quantities
  without prices.
- **Quotes** (*devis*, `DV-2026/0001`): article, quantity, unit price and total price per
  line and one total, with no VAT; the client is optional. Editable and deletable, printed
  and exported to PDF like invoices. A quote is not an invoice: no stamp duty, withholding,
  net to pay or amount in words.
- **Printing**: preview in the app and export to PDF (A4), with the company logo, the
  Article 18 mentions, a VAT summary per rate, the total in words ("Arrêtée la présente
  facture à la somme de …") and an optional "DUPLICATA" copy mark.

**Calculation**

- All amounts are integers in millimes (1 TND = 1000 millimes); no floating point anywhere.
- VAT per line at 19 %, 13 % or 7 % by default; the rate list is editable in Settings when a
  Finance Law changes it.
- Line discounts, a VAT summary per rate, totals excl. VAT, VAT, incl. VAT and net to pay.
- **Timbre fiscal** (stamp duty): set its amount in Settings; each invoice has a checkbox,
  ticked by default, to leave it off (for example for an export).
- **Retenue à la source** (withholding at source): set its rate and threshold in Settings; it
  applies to clients marked as withholding agents.
- Flat-rate suppliers (*régime forfaitaire*) charge no VAT, and neither do invoices to clients
  marked as not subject to VAT.

**Daily use**

- **Dashboard**: revenue excl. VAT for the month and the year (credit notes deducted),
  invoice and delivery-note counts, unpaid invoices with the amount to collect, the latest
  documents and the oldest unpaid invoices.
- **Clients and products**: the *matricule fiscal* is checked and normalized
  (`1234567X/A/M/000`); a client's VAT code and category code may be any letter, the
  company's must be a known code. Foreign clients take a free identifier. Products hold a
  label, unit, price and VAT rate.
- **Invoice editor**: searchable client and product fields (case- and accent-insensitive,
  also by matricule), live totals, validation of every required mention before saving.
- **Payments**: mark an invoice paid on a date, filter unpaid invoices, choose a payment
  method (transfer, cheque, cash, card, bill of exchange, other).
- **Invoice list** filtered by year, status, type and client, with search by number or client;
  delivery-note and quote lists by year, with search.
- **Settings**: company profile and logo, tax rules, numbering prefixes and digits, backup
  and restore. The language buttons (Français / العربية) are at the bottom of the sidebar.

## Installation

There is no public download yet; the installers are built from this repository (see
[Building the installers](#building-the-installers)). Two editions exist:

| Edition | Installer | Data folder (Windows) |
| --- | --- | --- |
| Normal, for real use | `Millim-Setup-<version>.exe` | `%APPDATA%\Millim` |
| Demonstration | `Millim-Demo-Setup-<version>.exe` | `%APPDATA%\Millim Demo` |

The demonstration edition fills an empty database with a fictitious company, five clients,
six products and nine invoices (three paid, one cancelled by a credit note) on its first
launch, and shows a "Version de démonstration" badge. Both editions can be installed side by
side; they never share data.

The installers are not code-signed, so Windows SmartScreen warns on first run ("More info",
then "Run anyway"). The installer lets you choose the folder and creates a desktop shortcut.

**Upgrading**: installing a new version over an old one keeps your data and updates the
database structure on first start. Make a backup in Settings before you upgrade.

## Getting started

1. On first launch, fill in the company profile: legal name, *matricule fiscal*, address and
   VAT regime (real or flat-rate). Contact details and a logo are optional.
2. In **Paramètres**, check the VAT rates, and enter the stamp duty and withholding figures if
   they apply to you. Both stay off until you enter them.
3. Add your **Clients** and, if you sell the same items often, your **Produits**.
4. Create an invoice from **Factures → Nouvelle facture** (or from the dashboard). Saving it
   gives it its number and creates its delivery note.
5. Open the invoice to preview it, export the PDF, mark it paid, or cancel it with a credit
   note.

## Your data and backups

Everything (company profile, clients, products, documents, settings) is in one file,
`millim.db`, in the data folder above; its full path is shown in **Paramètres → Sauvegarde et
restauration**.

- **Créer une sauvegarde** writes a consistent copy of the database wherever you choose,
  even while the app is in use. Keep copies on another medium (USB key, external disk).
- **Restaurer une sauvegarde** checks that the file is a Millim database this version can
  open, then replaces the current data with it. The previous file is kept next to it as
  `millim.db.before-restore`.

There is no automatic backup: invoices are legal records to keep for years, so back up
regularly.

## Legal status

Millim implements the mandatory mentions of Article 18 of the VAT Code and refuses to save an
invoice that misses one. The legal sources and the calculation rules are in
[`docs/PLAN.md`](docs/PLAN.md).

What is still open:

- **Accountant review**: the calculations and the PDF layout have not yet been checked
  against real invoices by an accountant.
- **Stamp duty and withholding**: their amounts and conditions are not built in; you enter
  them in Settings.
- **Decisions to confirm**: editable and deletable invoices after numbering, no VAT on
  invoices to clients not subject to VAT, the per-invoice stamp duty checkbox, a delivery
  note for every invoice. Each is recorded with its reasoning under "Open questions for the
  human" in [`PROGRESS.md`](PROGRESS.md).
- **El Fatoora**: electronic invoicing (TEIF XML, electronic signature, TTN registration) is
  planned as phase 9 and not started.

## Development

**Requirements**: Node.js and npm (developed with Node.js 24). No C/C++ toolchain is needed:
`better-sqlite3` ships prebuilt binaries for Windows, Linux and macOS.

```sh
npm install
npm run dev          # start the app with hot reload
npm run dev:demo     # same, as the demonstration edition
```

The renderer (the UI) reloads on save. Code in `src/main/`, including the PDF and preview
HTML it renders from `src/shared/`, only changes after restarting `npm run dev`.

| Script | What it does |
| --- | --- |
| `npm run dev` / `npm run dev:demo` | Run the app in development |
| `npm run typecheck` | TypeScript checks for the main process and the renderer |
| `npm run lint` | ESLint |
| `npm test` | Unit and integration tests (Vitest, real SQLite databases) |
| `npm run build` | Compile to `out/` |
| `npm run dist:win` / `npm run dist:win:demo` | Windows installers (NSIS, x64) |
| `npm run dist:linux` / `npm run dist:linux:demo` | Linux AppImage and `.tar.gz` |

Before each commit, run `npm run typecheck`, `npm run lint` and `npm test`. The working
rules for this repository are in [`RULES.md`](RULES.md); in short:

- Business logic (money, VAT, totals, validation, numbering) lives in `src/shared/` as pure
  functions, each one tested.
- The UI never computes totals itself; amounts are integers in millimes, rates integers in
  basis points (19 % = 1900).
- Every form and every IPC payload is validated with `zod`; the renderer talks to the main
  process only through the typed preload API (`contextIsolation` on, `nodeIntegration` off).
- Legal rules and rates are never invented: a missing rule becomes a `TODO(LEGAL)` note.
- Database changes are new numbered files in `migrations/`, applied in order on start-up,
  each in its own transaction.

## Building the installers

```sh
npm run dist:win         # dist/empty/Millim-Setup-<version>.exe
npm run dist:win:demo    # dist/demo/Millim-Demo-Setup-<version>.exe
```

Windows installers can be built on Linux: `electron-builder` downloads the Windows Electron
package (about 160 MB) into `~/.cache/electron` on the first build and reuses it afterwards.
The version comes from `package.json`. The manual test checklist to run on a clean Windows
machine before handing out a build is in [`QA.md`](QA.md).

## Project structure

```text
src/
  shared/      pure business logic: money, VAT and totals (invoice-calc), matricule fiscal,
               numbering, mandatory mentions, amount in words, printed HTML, zod schemas,
               IPC contract
  main/        Electron main process
    db.ts          opens the database and applies the migrations
    ipc.ts         IPC handlers, each validated with zod
    repositories/  SQL access per table
    services/      invoices, delivery notes, dashboard, PDF export, backup, demo data
  preload/     the typed bridge between the UI and the main process
  renderer/    React UI: screens, shared UI kit, French and Arabic translations
migrations/    SQLite schema, one numbered file per change
tests/         Vitest tests
build/         application icon
docs/PLAN.md   the build plan, legal requirements and calculation rules
```

## Documentation

- [`docs/PLAN.md`](docs/PLAN.md): legal requirements with sources, data model, calculation
  rules with a worked example, and the phased build plan.
- [`RULES.md`](RULES.md): working and code rules for contributors.
- [`PROGRESS.md`](PROGRESS.md): current status, a log of every task with its checks, and the
  open questions for the business owner and the accountant.
- [`QA.md`](QA.md): the manual test checklist for a release.

No license has been chosen for this project yet.
