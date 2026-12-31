# QA.md — manual checklist before a release

Run this on a clean Windows machine with the installer from `npm run dist:win`
(`dist/empty/Millim-Setup-<version>.exe`). Tick every box. A failure blocks the release;
write it in `PROGRESS.md` under "Blocked tasks".

The database lives in `%APPDATA%\Millim\millim.db`. Settings → Backup shows the exact path.

## Editions

| Build | Command | Output | Data folder |
| --- | --- | --- | --- |
| Empty (real use) | `npm run dist:win` | `dist/empty/Millim-Setup-<version>.exe` | `%APPDATA%\Millim` |
| Demo, Windows | `npm run dist:win:demo` | `dist/demo/Millim-Demo-Setup-<version>.exe` | `%APPDATA%\Millim Demo` |
| Demo, Linux (Fedora) | `npm run dist:linux:demo` | `dist/demo/Millim-Demo-<version>-linux-x86_64.AppImage` and `…-linux-x64.tar.gz` | `~/.config/Millim Demo` |

The demo edition fills an empty database with a fictitious company, five clients, six
products, nine invoices (three paid, one cancelled by a credit note, one dated today) on its
first launch, and shows a
"Version de démonstration" badge. Both editions can be installed side by side; they never
share data. To start the demo again from scratch, quit it and delete its data folder.

On Fedora the AppImage needs FUSE 2 (`sudo dnf install fuse-libs`, then
`chmod +x Millim-Demo-*.AppImage`). Without it, run it with `--appimage-extract-and-run`,
or unpack the `.tar.gz` and start `millim-invoicing` inside it.

## 0. Demo edition (Windows and Fedora)

- [ ] First launch opens straight on the dashboard with the demo badge; no welcome screen.
- [ ] The list shows 9 invoices numbered `<year>/0001` to `/0009` in date order and the credit
      note `AV-<year>/0001`; no draft.
- [ ] A new invoice saved with a blank description is refused with "la désignation est
      obligatoire"; once fixed it is saved as `<year>/0010`.
- [ ] Quit and relaunch: your changes are still there (the demo data is not re-created).
- [ ] Sections 4 to 8 below can be run on the demo data as well.

## 1. Install and first run

- [ ] The installer offers a choice of folder, then creates a desktop shortcut "Millim".
- [ ] First launch shows the welcome screen, not the sidebar.
- [ ] The welcome screen warns that El Fatoora e-invoicing is not supported yet.
- [ ] Switching to العربية flips the whole screen right to left; switching back restores it.
- [ ] Entering an invalid matricule fiscal (e.g. `123/A/M/000`) shows an error and Save stays disabled.
- [ ] Choosing the real regime with a VAT code `N` matricule is refused on save.
- [ ] Saving a valid profile (e.g. `1234567X/A/M/000`, real regime) opens the main screen.

## 2. Settings

- [ ] Choosing a logo shows its preview; removing it clears it.
- [ ] Tax rules: the warning that the values must be confirmed by an accountant is visible.
- [ ] Adding a VAT rate (e.g. 9 %) makes it available in the product form; removing it hides it again.
- [ ] The last VAT rate cannot be removed.
- [ ] Numbering preview follows the prefixes and digit count typed in.

## 3. Clients and products

- [ ] Create a company client with a matricule typed loosely (`430900x a/m/000`): it is stored as `0430900X/A/M/000`.
- [ ] Create a company client with other code letters (`1234567x z q 000`): it is stored as
      `1234567X/Z/Q/000`; a digit in a letter position (`1234567X/Z/1/000`) is refused.
- [ ] Create a foreign client with a free identifier: it is kept as typed.
- [ ] Search finds clients by name and by matricule.
- [ ] Create a product at 150,000 TND HT, VAT 19 %; the rate list shows only configured rates.

## 4. Invoice: save, edit, delete

- [ ] New invoice: pick the client, add the lines of test case 1 (docs/PLAN.md):
      2 × 150,000 @ 19 %, 1 × 80,500 −10 % @ 7 %, 3 × 12,333 @ 19 %.
- [ ] Totals show: VAT 19 % base 336,999 VAT 64,030; VAT 7 % base 72,450 VAT 5,072;
      total HT 409,449; total VAT 69,102; total TTC 478,551.
- [ ] Clear a line description and press Enregistrer: the missing mention is listed, nothing is saved.
- [ ] Fix it and save: the invoice opens numbered `2026/0001` (current year); quit and reopen, it is intact.
- [ ] Editing the client's address afterwards does not change the invoice until the invoice itself
      is edited and saved again.
- [ ] Modifier → change a quantity → Enregistrer: totals change, the number and issue date stay.
- [ ] In the editor, typing part of a client name without accents (or part of its matricule) filters
      the client list; typing in "Remplir depuis un produit…" filters products and Enter fills the line.
- [ ] With a stamp duty set in Settings, "Timbre fiscal" is ticked on a new invoice; unticking it
      removes the stamp from the totals and the PDF, and the invoice reopens unticked.
- [ ] Supprimer on the latest invoice says its number will be reused; the next invoice takes it.
- [ ] Supprimer on an older invoice warns that its number will be missing from the series.
- [ ] An invoice cancelled by a credit note shows neither Modifier nor Supprimer until the credit
      note is deleted.
- [ ] The invoice PDF ends with three empty boxes: "Signature client", "Signature livreur",
      "Signature Sce"; a credit note's PDF has none.

## 4a. Tableau de bord

- [ ] The app opens on "Tableau de bord": revenue excluding VAT for the month and the year (credit
      notes deducted), invoice and delivery-note counts for the year, unpaid invoices and amount due.
- [ ] Saving, paying or cancelling an invoice changes those figures when the dashboard is reopened.
- [ ] A row of "Dernières factures" or "Impayées les plus anciennes" opens that invoice.

## 4b. Bons de livraison

- [ ] Saving a new invoice also creates its delivery note `BL-<year>/0001`; the invoice view links to it.
- [ ] "Bons de livraison" → "Nouveau bon de livraison" → save: the note and its invoice are both created.
- [ ] The delivery note shows the date, the supplier and client names and addresses, and each
      numbered designation with its quantity — no price, VAT, total or invoice number.
- [ ] The delivery note ends with the same three signature boxes.
- [ ] Modifier on the delivery note edits its invoice; the note follows (same BL number).
- [ ] Supprimer on the delivery note says the invoice is deleted too; both disappear.
- [ ] Settings → Numérotation: the delivery-note prefix changes the next BL number.

## 4c. Devis

- [ ] "Devis" → "Nouveau devis": lines from products; the columns are Article, Quantité,
      Prix unitaire HT, Prix total HT — no TVA column — and one "Total HT" line, with no stamp
      duty, payment method or discount.
- [ ] The client is optional: save without one; pick one then "Sans client" removes it again.
- [ ] Save: the quote opens numbered `DV-<year>/0001`; Aperçu shows Article | Quantité |
      Prix unitaire HT | Prix total HT and Total HT, with no VAT recap, no TVA/TTC and no
      "Arrêté le présent devis…", at once (under Wine the frame stayed blank until the page
      scrolled). A quote without client prints no client box; the list shows "—" as client.
- [ ] Exporter en PDF offers `DV-<year>-0001.pdf` and writes a readable A4 PDF.
- [ ] For a client not subject to VAT: "Prix unitaire" / "Prix total" and "Total", without HT.
- [ ] A quote saved before this version opens with the same lines and its total HT.
- [ ] Modifier keeps the number; a date in another year is refused.
- [ ] Supprimer on the latest quote says its number will be reused; the next quote takes it.
- [ ] A client used by a quote cannot be deleted.

## 5. PDF

- [ ] Preview shows every mandatory mention: dates, number, client name/address/matricule,
      supplier matricule, designations, unit prices HT, VAT rate and amount per rate,
      the amount in words and NET À PAYER.
- [ ] Export PDF proposes `Facture-2026-0001.pdf`; the saved PDF matches the preview.
- [ ] Ticking "Duplicata" adds the DUPLICATA watermark to the preview and the PDF.

## 6. Daily use

- [ ] The invoice list filters by year, status, client, "unpaid only" and search.
- [ ] Mark the invoice paid: it leaves the "unpaid only" list; mark it unpaid again.
- [ ] Create a credit note from the issued invoice: it is numbered `AV-2026/0001`,
      its amounts are negative and the invoice shows "cancelled by AV-2026/0001".
- [ ] The credit note exports to `Avoir-AV-2026-0001.pdf`.

## 7. Backup and restore

- [ ] Create a backup to a USB key or another folder.
- [ ] Uninstall, delete `%APPDATA%\Millim`, reinstall, enter any company profile.
- [ ] Restore the backup: the same invoices, clients, products and settings come back.
- [ ] Restoring a file that is not a Millim backup shows an error and changes nothing.

## 8. Arabic mode

- [ ] Every screen (list, editor, view, clients, products, report, settings) is right to left,
      with no French text left except the printed invoice (which stays in French).
- [ ] Amounts and numbers stay readable (Latin digits, decimal comma).
