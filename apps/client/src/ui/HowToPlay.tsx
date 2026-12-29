const STEPS = [
  'Six guesses a round, six rounds.',
  'Green: right letter, right place.',
  'Yellow: right letter, wrong place.',
  'Same number of guesses? The faster one wins.',
]

/** The same four lines as the game's page on brandon.party. */
export const HowToPlay = () => (
  <section className="how" aria-labelledby="how-title">
    <h2 id="how-title">How to play</h2>
    <ul>{STEPS.map((step) => <li key={step}>{step}</li>)}</ul>
  </section>
)
