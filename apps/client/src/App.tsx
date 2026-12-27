import { useEffect } from 'react'
import { DEAD_LINK_MESSAGE, describeJoinError, joinWordyMatch, launchJoinCode, reconnectWordy } from './net/wordy'
import { useWordyStore } from './store'
import { Lobby } from './ui/Lobby'
import { Round } from './ui/Round'
import { Returning } from './ui/Returning'
import { WaitingRoom } from './ui/WaitingRoom'

export function App() {
  const status = useWordyStore((s) => s.status)
  const view = useWordyStore((s) => s.view)

  useEffect(() => {
    const code = launchJoinCode(window.location.search)
    if (code) {
      joinWordyMatch(code).catch((e: unknown) => {
        const gone = (e as { code?: unknown } | null)?.code === 'NOT_FOUND'
        useWordyStore.getState().setToast(gone ? DEAD_LINK_MESSAGE : describeJoinError(e))
        useWordyStore.getState().setStatus('error')
      })
      // keep test knobs in the url for the E2E; drop the invite's params so a reload does not rejoin a dead room
      const u = new URL(window.location.href)
      u.searchParams.delete('join')
      u.searchParams.delete('seat')
      u.searchParams.delete('name')
      window.history.replaceState(null, '', u.pathname + (u.search || ''))
    } else {
      void reconnectWordy()
    }
  }, [])

  if (status === 'idle' || status === 'connecting' || status === 'error') return <Lobby />
  if (status === 'waiting') return <WaitingRoom />
  if (view === null) return status === 'reconnecting' ? <Returning /> : <Lobby />
  return <Round />
}
