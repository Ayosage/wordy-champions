import { createMatchObject, type CreateOptions, type CreateResult } from '@ayosage/match-core'
import { wordyAdapter } from './adapter'

/** Fewest humans a real match needs. Bots make up the difference only in a room that asked for them. */
const MIN_HUMANS = wordyAdapter.players.min

/**
 * The Wordy match object, with one house rule on top of match-core.
 *
 * Bots are a local test aid, not a product feature. match-core gates room
 * *creation* with `botsRequireTestKnobs`, but its Start seats a bot on
 * every empty chair regardless, and its `configure` can raise the bot count
 * at any time, so a solo host in production would get a table of solvers.
 * A room records at creation whether bots were asked for (which the create
 * route only allows under TEST_KNOBS); in every other room Start shrinks
 * the table to the people present, and a lone host is refused.
 */
export class WordyMatch extends createMatchObject(wordyAdapter) {
  override async create(opts: CreateOptions): Promise<CreateResult> {
    const result = await super.create(opts)
    if (result.status !== 'created') return result
    // `bots > 0` got past the create route, so the test knobs are on for this room.
    this.ctx.storage.sql.exec("INSERT INTO meta (k, v) VALUES ('botsAllowed', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", opts.bots > 0 ? '1' : '')
    return result
  }

  override handleConfigure(seat: number, players: number, bots: number): void {
    if (bots !== 0 && !this.botsAllowed())
      return this.sendToSeat(seat, { t: 'error', code: 'BAD_CONFIG', message: 'This match has no bots.' })
    super.handleConfigure(seat, players, bots)
  }

  override handleStart(seat: number): void {
    if (seat !== 0 || this.lobby()?.phase !== 'waiting' || this.botsAllowed()) return super.handleStart(seat)
    // before the table shrinks: a refused Start must leave it as it was. It also notices who has really gone, so count after it.
    if (this.refuseUnready()) return
    const lobby = this.lobby()!
    // a seat held for someone who is reconnecting is not a player yet
    if (lobby.connected.filter(Boolean).length < MIN_HUMANS) {
      const message = `Wordy needs ${MIN_HUMANS} players. Send the code to someone and start when they are in.`
      return this.sendToSeat(seat, { t: 'error', code: 'NEED_PLAYERS', message })
    }
    // Shrink the table to the people present first: match-core's Start seats a
    // bot on every chair still empty, and this way there are none left to fill.
    const seated = lobby.seats.length
    if (seated < lobby.targetPlayers || lobby.botCount > 0) super.handleConfigure(seat, seated, 0)
    super.handleStart(seat)
  }

  /** Recorded at creation. A room from before this rule, or one created without bots, says no. */
  private botsAllowed(): boolean {
    const row = this.ctx.storage.sql.exec("SELECT v FROM meta WHERE k = 'botsAllowed'").toArray()[0] as { v?: string } | undefined
    return row?.v === '1'
  }
}
