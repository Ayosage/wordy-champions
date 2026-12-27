import { leaveMatch } from '../net/wordy'

/** A reload in the middle of a match, before the server has answered. */
export function Returning() {
  return (
    <main className="screen returning">
      <h1 className="wordmark small-mark"><em>Wordy</em> Champions</h1>
      <div className="tiles waiting-tiles" aria-hidden="true">{[0, 1, 2, 3, 4].map((i) => <span key={i} />)}</div>
      <p role="status">Getting you back to your match.</p>
      <button type="button" className="btn link" onClick={leaveMatch}>Leave match</button>
    </main>
  )
}
