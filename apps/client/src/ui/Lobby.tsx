import { useState } from 'react'
import { createWordyMatch, describeJoinError, hasSavedMatch, joinWordyMatch, rejoinMatch } from '../net/wordy'
import { useWordyStore } from '../store'
import { BackToHub } from './BackToHub'
import { BOT_COUNTS, PLAYER_COUNTS, Segmented } from './Segmented'

/** `?bots=` in the URL is the developer's switch for the test-bot control; the Worker refuses bots anyway unless TEST_KNOBS=1. */
const TEST = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('bots')

export function Lobby() {
  const status = useWordyStore((s) => s.status)
  const toast = useWordyStore((s) => s.toast)
  const setToast = useWordyStore((s) => s.setToast)
  const [code, setCode] = useState('')
  const [players, setPlayers] = useState(4)
  const [bots, setBots] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const busy = status === 'connecting'

  async function withCatch(fn: () => Promise<void>) {
    try {
      setError(null)
      setToast(null)
      await fn()
    } catch (e) {
      setError(describeJoinError(e))
      useWordyStore.getState().setStatus('idle')
    }
  }

  const shown = error ?? (status === 'error' ? toast : null)
  return (
    <main className="screen lobby">
      <BackToHub />
      <div className="lobby-name">
        <h1 className="wordmark"><em>Wordy</em><br />Champions</h1>
        <p>Everyone gets the same five-letter word. Fewest guesses wins the round, and the fastest breaks a tie. Six rounds.</p>
      </div>
      <div className="panel">
      <fieldset className="field">
        <legend className="label">Players</legend>
        <Segmented label="Players" options={PLAYER_COUNTS} value={players} prefix="players" disabled={busy}
          onChange={(n) => { setPlayers(n); setBots((b) => Math.min(b, n - 1)) }} />
      </fieldset>
      {TEST && (
        <fieldset className="field">
          <legend className="label">Test bots</legend>
          <Segmented label="Bots" options={BOT_COUNTS} value={bots} prefix="bots" disabled={busy} isDisabled={(n) => n > players - 1} onChange={setBots} />
        </fieldset>
      )}
      <button type="button" className="btn primary" data-testid="create-button" disabled={busy} onClick={() => void withCatch(() => createWordyMatch(players, bots))}>
        {busy ? 'Connecting' : 'Create match'}
      </button>
      <div className="field">
        <label className="label" htmlFor="join-code">Join with a code</label>
        <div className="join-row">
        <div className="slots">
        {[0, 1, 2, 3].map((i) => <span key={i} aria-hidden="true" className={i === Math.min(code.length, 3) ? 'slot next' : 'slot'}>{code[i] ?? ''}</span>)}
        <input id="join-code" className="slots-input" data-testid="join-input" value={code} maxLength={4} autoCapitalize="characters" autoComplete="off" spellCheck={false}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
          onKeyDown={(e) => { if (e.key === 'Enter' && code.length === 4 && !busy) void withCatch(() => joinWordyMatch(code)) }} />
        </div>
        <button type="button" className="btn quiet" data-testid="join-button" disabled={busy || code.length !== 4} onClick={() => void withCatch(() => joinWordyMatch(code))}>
          Join
        </button>
        </div>
      </div>
      {shown && <p className="error" role="alert" data-testid="lobby-error">{shown}</p>}
      {status === 'error' && hasSavedMatch() && (
        <button type="button" className="btn" data-testid="rejoin" onClick={() => void rejoinMatch()}>Rejoin match</button>
      )}
        <footer className="lobby-legal"><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a></footer>
      </div>
    </main>
  )
}
