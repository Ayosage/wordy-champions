import { useEffect, useState } from 'react'
import { configureLobby, leaveMatch, removePlayer, setReady, startMatch } from '../net/wordy'
import { useWordyStore } from '../store'
import { BackToHub } from './BackToHub'
import { HowToPlay } from './HowToPlay'
import { BOT_COUNTS, PLAYER_COUNTS, Segmented } from './Segmented'
import { Tiles } from './Tiles'
import { humanTarget, inviteLink, maxBots, notReady, seatLabel, startCount, startPlan, tableSummary, waitingFor } from './waitingRoomLogic'

function useCopy(): [string | null, (what: string, text: string) => void] {
  const [copied, setCopied] = useState<string | null>(null)
  return [
    copied,
    (what, text) => {
      const failed = () => useWordyStore.getState().setToast(`Copying is blocked here. The code is ${useWordyStore.getState().roomId}.`)
      if (!navigator.clipboard) return failed()
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(what)
        setTimeout(() => setCopied(null), 1500)
      }, failed)
    },
  ]
}

export function WaitingRoom() {
  const roomId = useWordyStore((s) => s.roomId)
  const seat = useWordyStore((s) => s.seat)
  const seats = useWordyStore((s) => s.seats)
  const connected = useWordyStore((s) => s.connected)
  const targetPlayers = useWordyStore((s) => s.targetPlayers)
  const botCount = useWordyStore((s) => s.botCount)
  const seatNames = useWordyStore((s) => s.seatNames)
  const people = useWordyStore((s) => s.people)
  const toast = useWordyStore((s) => s.toast)
  const toastSeq = useWordyStore((s) => s.toastSeq)
  const [copied, copy] = useCopy()

  // the object's own refusals (a seat emptied between render and Start) are a glance, not a banner
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => useWordyStore.getState().setToast(null), 2500)
    return () => clearTimeout(id)
  }, [toast, toastSeq])

  const code = roomId ?? ''
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const humans = humanTarget(targetPlayers, botCount)
  const isHost = seat === 0
  const table = targetPlayers ?? 4
  const present = connected.filter(Boolean).length
  const start = startPlan({ isHost, seated: seats.length, present, targetPlayers, botCount })
  const botCap = maxBots(table, seats.length)
  const seated = seats.length

  const here = seated + botCount
  const open = Math.max(0, humans - seated)
  const playing = startCount(seated, start)
  const slow = notReady(people, connected)
  const ready = seat !== null && !!people?.[seat]?.ready

  return (
    <main className="screen waiting">
      <BackToHub leave={leaveMatch} />
      <h1 className="wordmark small-mark"><em>Wordy</em> Champions</h1>
      <section className="invite" aria-label="Invite">
        <Tiles word={code} label="Match code" testId="join-code" />
        <div className="wr-actions">
          <button type="button" className="btn quiet" data-testid="copy-code" onClick={() => copy('code', code)}>{copied === 'code' ? 'Copied' : 'Copy code'}</button>
          <button type="button" className="btn quiet" data-testid="copy-link" onClick={() => copy('link', inviteLink(origin, code))}>{copied === 'link' ? 'Copied' : 'Copy invite link'}</button>
        </div>
        <p>Send the code or the link to your friends. The match starts when everyone is ready and {isHost ? 'you press Start' : 'the host presses Start'}. {botCount > 0 ? 'Bots take the open seats.' : 'Open seats are dropped.'}</p>
      </section>
      <ul className="seats" aria-label="seats">
        {seats.map((_, i) => (
          <li className={`seat${i === seat ? ' me' : ''}${connected[i] ? '' : ' away'}`} key={i}>
            <span className="who" dir="auto">{seatLabel(seatNames, i)}</span>
            <span className="note">{!connected[i] ? 'Reconnecting' : i === 0 ? 'Host' : !people ? 'Here' : people[i]?.ready ? 'Ready' : 'Not ready'}{i === seat ? ' (you)' : ''}</span>
            {isHost && i !== seat && people?.[i] && (
              <button type="button" className="remove" aria-label={`Remove ${seatLabel(seatNames, i)}`} onClick={() => removePlayer(people[i]!.id)}>Remove</button>
            )}
          </li>
        ))}
        {Array.from({ length: botCount }, (_, i) => (
          <li className="seat" key={`bot-${i}`} data-testid={`bot-seat-${i}`}><span className="who">Bot {i + 1}</span><span className="note">Ready</span></li>
        ))}
        {Array.from({ length: open }, (_, i) => (
          <li className="seat empty" key={`empty-${i}`}><span className="who">Open seat</span></li>
        ))}
      </ul>
      <HowToPlay />
      <div className="wr-foot">
        <div className="wr-status" role="status" aria-live="polite" data-testid="status">
          {open === 0 && present === seated ? 'Everyone is here' : 'Waiting for players'} ({here}/{targetPlayers ?? '?'})
        </div>
        {isHost ? (
          <>
            <fieldset className="field">
              <legend className="label">Players at the table</legend>
              <Segmented label="Players" options={PLAYER_COUNTS} value={table} prefix="players" isDisabled={(n) => n < seated} onChange={(n) => configureLobby(n, Math.min(botCount, maxBots(n, seated)))} />
            </fieldset>
            {botCount > 0 && (
              <fieldset className="field">
                <legend className="label">Test bots</legend>
                <Segmented label="Bots" options={BOT_COUNTS} value={botCount} prefix="bots" isDisabled={(n) => n > botCap} onChange={(n) => configureLobby(table, n)} />
              </fieldset>
            )}
            {start.kind === 'ready' && (
              <button type="button" className="btn primary" data-testid="start-now" disabled={slow.length > 0} onClick={startMatch}>
                {slow.length > 0 ? waitingFor(slow, seatNames) : `Start with ${playing} ${playing === 1 ? 'player' : 'players'}`}
              </button>
            )}
            {start.kind === 'wait' && (
              <button type="button" className="btn primary" data-testid="start-now" disabled>
                {start.need === 1 ? 'Waiting for one more player' : `Waiting for ${start.need} more players`}
              </button>
            )}
          </>
        ) : (
          <>
            {people && (
              <button type="button" className={ready ? 'btn quiet' : 'btn primary'} data-testid="ready" onClick={() => setReady(!ready)}>
                {ready ? "I'm not ready" : "I'm ready"}
              </button>
            )}
            <p data-testid="table-summary">Table: {tableSummary(table, botCount)}. The host can change it before the match starts.</p>
          </>
        )}
        {toast && <p className="error" role="alert" data-testid="wr-error">{toast}</p>}
        <button type="button" className="btn link" data-testid="leave-match" onClick={leaveMatch}>Leave match</button>
      </div>
    </main>
  )
}
