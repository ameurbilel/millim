import { useEffect, useState } from 'react'
import type { JSX } from 'react'

export default function App(): JSX.Element {
  const [answer, setAnswer] = useState<string>('')

  useEffect(() => {
    let mounted = true
    void window.api.ping().then((pong) => {
      if (mounted) setAnswer(pong)
    })
    return () => {
      mounted = false
    }
  }, [])

  return (
    <div className="app">
      <p data-testid="ping-answer">{answer}</p>
    </div>
  )
}
