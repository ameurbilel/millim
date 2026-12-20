import { useCallback, useEffect, useRef, useState } from 'react'
import type { Channel, ChannelInput, ChannelOutput } from '@shared/ipc'
import { call } from './api'

export type Query<T> = {
  data: T | undefined
  error: unknown
  loading: boolean
  reload(): void
}

/**
 * Load a channel's data and reload it when `input` changes (compared as JSON, so an
 * inline object literal does not loop). Stale answers of an older input are dropped.
 */
export function useQuery<C extends Channel>(
  channel: C,
  ...args: ChannelInput<C> extends void ? [] : [ChannelInput<C>]
): Query<ChannelOutput<C>> {
  const [data, setData] = useState<ChannelOutput<C>>()
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [version, setVersion] = useState(0)
  const key = JSON.stringify(args[0] ?? null)
  const argsRef = useRef(args)
  argsRef.current = args

  useEffect(() => {
    let current = true
    setLoading(true)
    call(channel, ...argsRef.current)
      .then((result) => {
        if (!current) return
        setData(result)
        setError(null)
      })
      .catch((failure: unknown) => {
        if (current) setError(failure)
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [channel, key, version])

  const reload = useCallback(() => setVersion((value) => value + 1), [])
  return { data, error, loading, reload }
}
