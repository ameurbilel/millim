import { createContext, useContext, useMemo, useState, type JSX, type ReactNode } from 'react'

/** Every screen of the app. No router library: the app has one window and no URLs. */
export type Route =
  | { name: 'dashboard' }
  | { name: 'invoices' }
  | { name: 'invoice'; id: number }
  | { name: 'newInvoice' }
  | { name: 'deliveryNotes' }
  | { name: 'deliveryNote'; id: number }
  | { name: 'newDeliveryNote' }
  | { name: 'quotes' }
  | { name: 'quote'; id: number }
  | { name: 'newQuote' }
  | { name: 'clients' }
  | { name: 'products' }
  | { name: 'settings' }

type RouterValue = { route: Route; navigate(route: Route): void }

const RouterContext = createContext<RouterValue | null>(null)

export function RouterProvider({ children }: { children: ReactNode }): JSX.Element {
  const [route, setRoute] = useState<Route>({ name: 'dashboard' })
  const value = useMemo(() => ({ route, navigate: setRoute }), [route])
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>
}

export function useRouter(): RouterValue {
  const value = useContext(RouterContext)
  if (value === null) throw new Error('useRouter outside RouterProvider')
  return value
}
