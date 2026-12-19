// Money is an integer number of millimes (1 TND = 1000 millimes).
// VAT rates are integers in basis points (19% = 1900). Never floats.
// Rates and legal fields are added in task 1.1 from docs/PLAN.md.
export type Millimes = number & { readonly __brand: 'millimes' }
export type BasisPoints = number & { readonly __brand: 'basis-points' }

// The renderer talks to the main process only through this API (RULES.md 25).
// `ping` is the only entry point until the document IPC of task 1.x is added.
export type Pong = 'pong'

export interface MillimApi {
  ping(): Promise<Pong>
}

declare global {
  interface Window {
    api: MillimApi
  }
}
