import type { CSSProperties } from 'react'

const PIECES = 48
const COLORS = ['var(--gold)', 'var(--cream)', 'var(--ok)', 'var(--red)']

/** One burst for the champion, then gone. CSS hides it under reduced motion. */
export function Confetti() {
  return (
    <div className="confetti" aria-hidden="true">
      {Array.from({ length: PIECES }, (_, i) => {
        // spread by index rather than Math.random so a re-render never reshuffles it
        const angle = ((i * 137.5) % 360) * (Math.PI / 180)
        const reach = 0.45 + ((i * 7) % 11) / 20
        const style = {
          '--dx': `${Math.round(Math.cos(angle) * reach * 420)}px`,
          '--dy': `${Math.round(Math.sin(angle) * reach * 200 - 120)}px`,
          '--spin': `${((i * 97) % 720) - 360}deg`,
          '--wait': `${(i % 6) * 25}ms`,
          background: COLORS[i % COLORS.length],
        } as CSSProperties
        return <i key={i} style={style} />
      })}
    </div>
  )
}
