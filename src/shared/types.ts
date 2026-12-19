// Money is an integer number of millimes (1 TND = 1000 millimes).
// VAT rates are integers in basis points (19% = 1900). Never floats.
// Rates and legal fields are added in task 1.1 from docs/PLAN.md.
export type Millimes = number & { readonly __brand: 'millimes' }
export type BasisPoints = number & { readonly __brand: 'basis-points' }
