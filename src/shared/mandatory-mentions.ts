/**
 * Article 18 II (VAT Code) mentions, from the table in `docs/PLAN.md` 15-25.
 * `checkMandatoryMentions` reports every problem in a draft at once, in one
 * order: header, supplier, client, lines. It never rewrites the draft and
 * never touches money: totals stay in `invoice-calc.ts` (RULES.md 22).
 *
 * Not implemented on purpose:
 * TODO(LEGAL): the suspended VAT amount ("TVA suspendue", docs/PLAN.md 25) is
 * "required when applicable", but neither `docs/PLAN.md` nor `tax-rules.ts`
 * says what makes it applicable or where it is stored, so no check exists yet.
 */

import { isValidVatRate } from './tax-rules'
import { CLIENT_TAX_ID, parseTaxId } from './tax-id'
import { isCalendarDate } from './dates'

export type DraftInvoice = {
  invoiceNumber?: string
  /** Calendar date written `YYYY-MM-DD`. */
  operationDate?: string
  supplier: {
    taxId?: string
    vatRegime: 'real' | 'flat_rate'
  }
  client: {
    type: 'company' | 'individual' | 'foreign'
    name?: string
    address?: string
    taxId?: string
    /** Subject to VAT; absent means yes. When false no VAT is charged, so no line rate. */
    vatRegistered?: boolean
  }
  lines: {
    description?: string
    unitPriceMillimes?: number
    vatRateBp?: number | null
  }[]
}

export type MissingMention = {
  code: string
  field: string
  message: string
}

export type MandatoryMentionsOptions = {
  /**
   * An invoice being typed has no number yet: numbering happens when it is
   * saved (RULES.md 27), so `INVOICE_NUMBER` is only required when this is
   * true. Saving an invoice (src/main/services/invoices.ts) passes it.
   */
  requireNumber?: boolean
  /** The configured VAT rates (`TaxConfig.vatRatesBp`); a real-regime line must use one. */
  vatRatesBp: readonly number[]
}

/** A text mention exists only when the field holds something other than spaces. */
function hasText(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== ''
}

/** Millimes are integers (RULES.md 15); 0 is allowed, negatives and fractions are not. */
function isIntegerMillimes(value: number | undefined): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function mention(code: string, field: string, message: string): MissingMention {
  return { code, field, message }
}

export function checkMandatoryMentions(
  draft: DraftInvoice,
  options: MandatoryMentionsOptions,
): MissingMention[] {
  const missing: MissingMention[] = []

  // --- header ---
  if (!isCalendarDate(draft.operationDate)) {
    missing.push(
      mention(
        'OPERATION_DATE',
        'operationDate',
        'The date of the operation is required and must be a real calendar date written YYYY-MM-DD.',
      ),
    )
  }
  if (options.requireNumber === true && !hasText(draft.invoiceNumber)) {
    missing.push(
      mention('INVOICE_NUMBER', 'invoiceNumber', 'The invoice number is required and cannot be empty.'),
    )
  }

  // --- supplier ---
  if (!hasText(draft.supplier.taxId)) {
    missing.push(mention('SUPPLIER_TAX_ID', 'supplier.taxId', 'The supplier tax ID is required.'))
  } else {
    const supplierTaxId = parseTaxId(draft.supplier.taxId)
    if (!supplierTaxId.ok) {
      missing.push(
        mention(
          'SUPPLIER_TAX_ID_INVALID',
          'supplier.taxId',
          `The supplier tax ID is not a valid matricule fiscal: ${supplierTaxId.error}.`,
        ),
      )
    } else if (draft.supplier.vatRegime === 'real' && !supplierTaxId.vatRegistered) {
      missing.push(
        mention(
          'SUPPLIER_NOT_VAT_REGISTERED',
          'supplier.taxId',
          `A supplier under the real VAT regime must carry VAT code A, B, D or P, found "${supplierTaxId.vatCode}".`,
        ),
      )
    }
  }

  // --- client ---
  if (!hasText(draft.client.name)) {
    missing.push(mention('CLIENT_NAME', 'client.name', 'The client name is required.'))
  }
  if (!hasText(draft.client.address)) {
    missing.push(
      mention('CLIENT_ADDRESS', 'client.address', 'The client full address is required.'),
    )
  }
  if (draft.client.type === 'company' && !hasText(draft.client.taxId)) {
    // TODO(LEGAL): docs/PLAN.md 20 requires the client matricule only when the client
    // is subject to the tax-existence declaration, and service providers and retailers
    // have exceptions. Those exceptions are not identified yet, so only a company is
    // asked for one for now.
    missing.push(
      mention('CLIENT_TAX_ID', 'client.taxId', 'The client tax ID is required for this client.'),
    )
  }
  if (hasText(draft.client.taxId)) {
    if (draft.client.type === 'foreign') {
      // A foreign client has no Tunisian matricule fiscal, so any non-empty text is kept.
      // TODO(LEGAL): which foreign identification, if any, must appear on the invoice?
    } else {
      // Same shape as the supplier's, but any VAT and category code letter (schemas.ts).
      const clientTaxId = parseTaxId(draft.client.taxId, CLIENT_TAX_ID)
      if (!clientTaxId.ok) {
        missing.push(
          mention(
            'CLIENT_TAX_ID_INVALID',
            'client.taxId',
            `The client tax ID is not a valid matricule fiscal: ${clientTaxId.error}.`,
          ),
        )
      }
    }
  }

  // --- lines ---
  if (draft.lines.length === 0) {
    missing.push(
      mention('NO_LINES', 'lines', 'An invoice must carry at least one line of goods or services.'),
    )
  }
  draft.lines.forEach((line, index) => {
    if (!hasText(line.description)) {
      missing.push(
        mention(
          'LINE_DESCRIPTION',
          `lines[${index}].description`,
          'The description of the goods or services is required.',
        ),
      )
    }
    if (!isIntegerMillimes(line.unitPriceMillimes)) {
      missing.push(
        mention(
          'LINE_UNIT_PRICE',
          `lines[${index}].unitPriceMillimes`,
          'The unit price excluding VAT is required, as a whole number of millimes.',
        ),
      )
    }
    if (draft.supplier.vatRegime === 'real' && draft.client.vatRegistered !== false) {
      if (!isValidVatRate(line.vatRateBp ?? Number.NaN, options.vatRatesBp)) {
        missing.push(
          mention(
            'LINE_VAT_RATE',
            `lines[${index}].vatRateBp`,
            'The VAT rate is required and must be one of the rates in the tax rules table.',
          ),
        )
      }
    }
    // TODO(LEGAL): flat-rate invoices carry no VAT rate per line; confirm which mention
    // replaces it (docs/PLAN.md 24 lists "VAT rate and VAT amount" only).
  })

  return missing
}
