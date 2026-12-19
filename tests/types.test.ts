import { describe, it, expectTypeOf } from 'vitest'
import type { MillimApi, Pong } from '../src/shared/types'

// Shape of the preload bridge, checked without Electron.
// `npm run typecheck` compiles tests/ (tsconfig.node.json), so these
// assertions fail the build when window.api changes shape.
describe('shared/types: ping bridge', () => {
  it('is an object with a single method ping', () => {
    expectTypeOf<MillimApi>().toEqualTypeOf<{ ping(): Promise<Pong> }>()
  })

  it('ping takes no arguments', () => {
    expectTypeOf<MillimApi['ping']>().parameters.toEqualTypeOf<[]>()
  })

  it('ping resolves to the literal "pong", not to string', () => {
    expectTypeOf<MillimApi['ping']>().returns.resolves.toEqualTypeOf<'pong'>()
  })
})
