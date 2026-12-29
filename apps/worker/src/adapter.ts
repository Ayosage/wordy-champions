import { z } from 'zod'
import type { GameAdapter, Placement } from '@ayosage/match-core'
import {
  applyGuess,
  createMatch,
  deadline,
  expire,
  expireEvents,
  guessEvents,
  placements,
  playerLeft,
  playerReturned,
  solverGuess,
  viewFor,
  type WordyEvent,
  type WordyState,
  type WordyView as RulesView,
} from '@wordy/rules'

/** `round` and `n` say which row the guess was typed for, so a copy that arrives twice cannot use a second row. */
export type WordyIntent =
  | { type: 'guess'; word: string; round?: number; n?: number }
  /** Only the server says this, for someone whose connection has been gone a while. */
  | { type: 'away' }

export type WordyView = RulesView & { now: number }

export const wordyAdapter: GameAdapter<WordyState, WordyIntent, WordyView, WordyEvent> = {
  slug: 'wordy',
  players: { min: 2, max: 8 },
  intentSchema: z.object({ type: z.literal('guess'), word: z.string().min(1).max(16), round: z.number().int().optional(), n: z.number().int().optional() }).strict(),
  create(opts, rng) {
    const knobs = {
      ...(typeof opts.rounds === 'number' ? { rounds: opts.rounds } : {}),
      ...(typeof opts.roundMs === 'number' ? { roundMs: opts.roundMs } : {}),
      ...(typeof opts.interludeMs === 'number' ? { interludeMs: opts.interludeMs } : {}),
    }
    return createMatch(opts.playerCount, opts.seed, opts.now, rng, knobs)
  },
  apply(state, intent, _rng, now) {
    if (intent.type === 'away') return playerLeft(state, intent.player, now)
    const stale =
      (intent.round !== undefined && intent.round !== state.round?.index) ||
      (intent.n !== undefined && intent.n !== state.round?.boards[intent.player]?.guesses.length)
    if (stale) return { code: 'STALE', message: 'That guess was already counted.' }
    return applyGuess(state, intent.player, intent.word, now)
  },
  left(state, seat, now) {
    const next = playerLeft(state, seat, now)
    return { state: next, events: expireEvents(state, next) }
  },
  returned: playerReturned,
  // the server's clock travels with the view: a player's own clock can be minutes out
  view: (state, seat) => ({ ...viewFor(state, seat), now: Date.now() }),
  events: (before, intent, after) => (intent.type === 'away' ? expireEvents(before, after) : guessEvents(before, after, intent.player)),
  redactEvent: (e) => e,
  drive(state, seat, kind, rng, memory) {
    // Nobody waits out the clock for a person who stays away. Bots (test only) solve.
    if (kind === 'pilot') return { intent: state.phase === 'ended' || state.gone?.includes(seat) ? null : { type: 'away', player: seat }, memory }
    if ( state.phase !== 'round' || !state.round) return { intent: null, memory }
    const board = state.round.boards[seat]
    if (!board || board.solvedAt !== null || board.failed) return { intent: null, memory }
    return { intent: { type: 'guess', word: solverGuess(board.guesses, rng), player: seat }, memory }
  },
  driveDelayMs: () => 1500,
  // long enough to unlock a phone or reload the page
  pilotGraceMs: 30_000,
  offerWindow: () => ({ open: false, everyoneAnswered: false }),
  offerWindowMs: 0,
  isEnded: (state) => state.phase === 'ended',
  winner: (state) => state.winner,
  result: (state): Placement[] => placements(state),
  turnNumber: (state) => state.history.length,
  currentSeat: () => 0,
  deadline,
  expire: (state, now, rng) => {
    const next = expire(state, now, rng)
    return { state: next, events: expireEvents(state, next) }
  },
}
