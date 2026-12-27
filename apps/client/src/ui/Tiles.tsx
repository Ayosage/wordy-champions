/** A word set in game tiles: the match code, the answer. Read out as one word, not letter by letter. */
export function Tiles({ word, label, testId, small = false }: { word: string; label: string; testId?: string; small?: boolean }) {
  return (
    <div className={small ? 'tiles small-tiles' : 'tiles'} role="img" aria-label={`${label} ${word}`} data-testid={testId}>
      {word.split('').map((c, i) => <span key={i}>{c}</span>)}
    </div>
  )
}
