import { leaveMatch } from '../net/wordy'
import { useWordyStore } from '../store'
import { Board } from './Board'
import { Confetti } from './Confetti'
import { Countdown } from './Countdown'
import { leaderSeat, solveTime, standings } from './scoreboardLogic'
import { LeaveLink } from './Round'
import { Tiles } from './Tiles'
import { seatLabel } from './waitingRoomLogic'

/** The interlude between rounds, and the final standings once the match has ended. */
export function Scoreboard() {
  const view = useWordyStore((s) => s.view)
  const seat = useWordyStore((s) => s.seat)
  const seatNames = useWordyStore((s) => s.seatNames)
  const result = useWordyStore((s) => s.ended)
  if (!view) return null
  const rows = standings(view.totals, seatNames)
  const last = view.lastRound
  const abandoned = result?.reason === 'abandoned'
  const ended = view.phase === 'ended'
  const champion = ended ? view.winner : null
  const draw = ended && champion === null
  const leader = ended ? champion : leaderSeat(view.totals)
  // second, first, third: the winner stands in the middle
  const podium = [rows[1], rows[0], rows[2]].filter((r) => r !== undefined)

  if (abandoned && !ended)
    return (
      <main className="screen returning">
        <h1 className="winner">Match closed</h1>
        <p>Everyone was away for ten minutes, so this match ended without a winner.</p>
        <button type="button" className="btn primary" data-testid="back-to-lobby" onClick={leaveMatch}>Back to lobby</button>
      </main>
    )

  return (
    <main className={ended ? 'screen scoreboard final' : 'screen scoreboard'}>
      <div className="topbar">
        <span className="round" data-testid="round-label">
          {ended ? 'Final' : <>Round {view.roundsPlayed} <span>/ {view.rounds}</span></>}
        </span>
        {!ended && view.interludeUntil !== null && <Countdown until={view.interludeUntil} calm label="Next round in" />}
      </div>

      {ended && champion !== null && (
        <section className="finale" data-testid="final-standings">
          <h1 className="winner"><span className="champ" dir="auto">{seatLabel(seatNames, champion)}</span> wins</h1>
          <div className="stands">
            {podium.map((r) => {
              const place = rows.indexOf(r) + 1
              return (
                <div className={`stand p${place}`} key={r.seat}>
                  <span className="who" dir="auto">{r.name}</span>
                  <div className="block"><b>{place}</b><span>{r.points} {r.points === 1 ? 'point' : 'points'}</span></div>
                </div>
              )
            })}
            <Confetti />
          </div>
          <button type="button" className="btn primary" data-testid="back-to-lobby" onClick={leaveMatch}>Back to lobby</button>
        </section>
      )}

      {draw && (
        <section className="finale" data-testid="final-standings">
          <h1 className="winner">It's a draw</h1>
          <p>Nobody solved a word, so nobody wins this one.</p>
          <button type="button" className="btn primary" data-testid="back-to-lobby" onClick={leaveMatch}>Back to lobby</button>
        </section>
      )}

      {last && (
        <div className="answer">
          <h2 role="status">{ended ? 'The last word was' : 'The word was'}</h2>
          <Tiles word={last.answer.toUpperCase()} label="The word was" testId="answer" small={ended} />
        </div>
      )}

      <ol className="table" data-testid="standings" aria-label="Standings">
        {rows.map((r, i) => {
          const sc = last?.scores[r.seat]
          const b = last?.boards[r.seat]
          return (
            <li className={`rowline${r.seat === leader ? ' lead' : ''}${r.seat === seat ? ' me' : ''}`} key={r.seat}>
              <div className="score">
                <span className="place">{draw ? 1 : i + 1}</span>
                <span className="who-line"><span className="who" dir="auto">{r.name}</span>{r.seat === seat && <span className="you">(you)</span>}</span>
                <span className="sum">{r.points}<small> {r.points === 1 ? 'point' : 'points'}</small></span>
                {sc && <span className="gained">+{sc.guessPoints + sc.placementPoints} this round</span>}
                {b && <span className="how">{b.solved ? `Solved in ${b.guesses.length}, ${solveTime(b.solveMs)}` : 'Not solved'}</span>}
              </div>
              {b && <Board guesses={b.guesses} draft="" marksOnly={false} shake={0} />}
            </li>
          )
        })}
      </ol>
      {!ended && <LeaveLink />}
    </main>
  )
}
