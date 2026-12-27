import { useWordyStore } from '../store'
import { leaderSeat } from './scoreboardLogic'
import { seatLabel } from './waitingRoomLogic'

/**
 * Everyone else's progress as colours only, on podiums. Phones show each
 * player's latest row in a strip under the header; desktops stand the podiums
 * on both sides of the board with the whole mini board. Both are rendered;
 * CSS picks one.
 */
export function Opponents() {
  const view = useWordyStore((s) => s.view)
  const seat = useWordyStore((s) => s.seat)
  const seatNames = useWordyStore((s) => s.seatNames)
  const connected = useWordyStore((s) => s.connected)
  if (!view?.round) return null
  const others = Object.entries(view.round.boards).filter(([s]) => Number(s) !== seat)
  const leader = leaderSeat(view.totals)
  const half = Math.ceil(others.length / 2)
  return (
    <div className="opps" role="group" aria-label="Other players">
      {[others.slice(0, half), others.slice(half)].map((side, i) => (
        <div className="side" key={i}>
          {side.map(([s, b]) => {
            const n = b.guesses.length
            const latest = b.guesses[n - 1]?.marks
            const name = seatLabel(seatNames, Number(s))
            const points = view.totals[Number(s)]?.points ?? 0
            const leads = Number(s) === leader
            const badge = b.solved ? `Solved in ${n}` : b.failed ? 'Out' : `${n} of 6`
            const away = connected[Number(s)] === false
            return (
              <div className={`opp${leads ? ' lead' : ''}${away ? ' away' : ''}`} key={s} data-testid={`opp-${s}`} role="group"
                aria-label={`${name}, ${points} points${leads ? ', in the lead' : ''}, ${b.solved ? `solved in ${n}` : b.failed ? 'out of guesses' : `${n} of 6 guesses`}${away ? ', disconnected' : ''}`}>
                <div className="opp-info">
                  <span className="name" dir="auto">{name}</span>
                  <span className="points">{points} {points === 1 ? 'point' : 'points'}</span>
                  <span className={b.solved ? 'badge solved' : 'badge'}>{away && !b.solved && !b.failed ? 'Away' : badge}{!away && !b.solved && !b.failed && <span className="long"> guesses</span>}</span>
                </div>
                <div className="mini" aria-hidden="true">
                  {Array.from({ length: 6 }).flatMap((_, r) =>
                    Array.from({ length: 5 }).map((_, c) => {
                      const m = b.guesses[r]?.marks[c]
                      return <b key={`${r}-${c}`} className={m ?? 'none'} />
                    }),
                  )}
                </div>
                <div className="last" aria-hidden="true">
                  {Array.from({ length: 5 }).map((_, c) => <b key={c} className={latest?.[c] ?? 'none'} />)}
                </div>
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
