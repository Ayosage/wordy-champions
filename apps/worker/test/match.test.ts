import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { createRoom, openHost, Seat } from './ws'
import type { WordyView } from '@wordy/rules'

const view = (m: { view?: unknown }) => m.view as WordyView
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('a Wordy match on the engine', () => {
  it('two humans play a one-round match: guesses are marked, the answer stays hidden', async () => {
    await createRoom('WRD1', 2, 0)
    const a = await Seat.open('WRD1')
    await a.next('welcome')
    const b = await Seat.open('WRD1')
    await b.next('welcome')
    b.send({ t: 'ready', ready: true })
    await wait(20)
    a.send({ t: 'start' })
    const first = view(await a.next('snapshot'))
    await b.next('snapshot')
    expect(first.phase).toBe('round')
    expect(JSON.stringify(first)).not.toMatch(/"answer"/)
    a.send({ t: 'intent', intent: { type: 'guess', word: 'zzzzz' } })
    expect((await a.next('error')).code).toBe('NOT_A_WORD')
    a.send({ t: 'intent', intent: { type: 'guess', word: 'crane' } })
    const afterA = view(await a.next('snapshot'))
    expect(afterA.round!.boards[0]!.guesses[0]!.word).toBe('crane')
    const seenByB = view(await b.next('snapshot'))
    expect(seenByB.round!.boards[0]!.guesses[0]!.word).toBeNull()
    expect(seenByB.round!.boards[0]!.guesses[0]!.marks).toHaveLength(5)
    // the other seat's board is untouched by someone else's guess
    expect(afterA.round!.boards[1]!.guesses).toHaveLength(0)
    expect(seenByB.round!.boards[1]!.guesses).toHaveLength(0)
  })

  it('a player who leaves ends the round for the ones who are done; a lost connection does not', async () => {
    for (const [code, how] of [['WRL1', 'close'], ['WRL2', 'drop']] as const) {
      await createRoom(code, 2, 0, { rounds: 2, interludeMs: 10_000, pilotDelayMs: 5_000 })
      const a = await Seat.open(code)
      await a.next('welcome')
      const b = await Seat.open(code)
      await b.next('welcome')
      b.send({ t: 'ready', ready: true })
      await wait(20)
      a.send({ t: 'start' })
      await a.next('snapshot')
      for (const word of ['crane', 'slate', 'brick', 'gumbo', 'lymph', 'dwarf']) a.send({ t: 'intent', intent: { type: 'guess', word } })
      await wait(60)
      b[how]()
      await wait(60)
      expect(view(a.latestSnapshot()!).phase).toBe(how === 'close' ? 'interlude' : 'round')
    }
  })

  it('stops waiting for someone whose connection stays gone', async () => {
    await createRoom('WRL3', 2, 0, { rounds: 2, interludeMs: 10_000, pilotDelayMs: 80 })
    const a = await Seat.open('WRL3')
    await a.next('welcome')
    const b = await Seat.open('WRL3')
    await b.next('welcome')
    b.send({ t: 'ready', ready: true })
    await wait(20)
    a.send({ t: 'start' })
    await a.next('snapshot')
    for (const word of ['crane', 'slate', 'brick', 'gumbo', 'lymph', 'dwarf']) a.send({ t: 'intent', intent: { type: 'guess', word } })
    await wait(40)
    b.drop()
    await wait(200)
    expect(view(a.latestSnapshot()!).phase).toBe('interlude')
    // a client cannot say it for anybody
    a.send({ t: 'intent', intent: { type: 'away' } })
    expect((await a.next('error')).code).toBe('BAD_MESSAGE')
  })

  it('tells the others when somebody who was away is back in the round, and times each person from when they went', async () => {
    await createRoom('WRL4', 3, 0, { rounds: 2, pilotDelayMs: 60 })
    const seats = [], tokens: string[] = []
    for (let i = 0; i < 3; i++) { const s = await Seat.open('WRL4'); tokens.push((await s.next('welcome')).token); seats.push(s) }
    const [a, b, c] = seats
    for (const s of [b!, c!]) s.send({ t: 'ready', ready: true })
    await wait(20)
    a!.send({ t: 'start' })
    await c!.next('snapshot')
    b!.drop()
    await wait(200)
    expect(view(c!.latestSnapshot()!).round!.boards[1]!.failed).toBe(true)
    await (await Seat.open('WRL4', { token: tokens[1] })).next('welcome')
    await wait(40)
    expect(view(c!.latestSnapshot()!).round!.boards[1]!.failed).toBe(false)
    const order = await runInDurableObject(env.MATCH.getByName('WRL4'), (o, ctx) => {
      ctx.storage.sql.exec('UPDATE seats SET connected = 0 WHERE seat < 2')
      const inner = o as unknown as { setMeta(v: Record<string, unknown>): void; loadState(): unknown; nextDrivenSeat(s: unknown): unknown }
      inner.setMeta({ 'droppedAt:0': 2000, 'droppedAt:1': 1000 })
      return inner.nextDrivenSeat(inner.loadState())
    })
    expect(order).toEqual({ seat: 1, kind: 'pilot' })
  })

  it('the round cap fails unfinished boards and, on the last round, ends the match', async () => {
    await createRoom('WRD2', 2, 0, { roundMs: 30 })
    const stub = env.MATCH.getByName('WRD2')
    const a = await Seat.open('WRD2')
    await a.next('welcome')
    const b = await Seat.open('WRD2')
    await b.next('welcome')
    b.send({ t: 'ready', ready: true })
    await wait(20)
    a.send({ t: 'start' })
    await a.next('snapshot')
    expect((await stub.deadlinesForTest())!.game).not.toBeNull()
    await wait(40)
    await runDurableObjectAlarm(stub)
    const ended = await a.next('ended')
    expect(ended.reason).toBe('win')
    const last = view(a.latestSnapshot()!)
    expect(last.phase).toBe('ended')
    expect(last.lastRound!.scores[0]).toMatchObject({ guesses: null, guessPoints: 0, placementPoints: 0 })
  })

  it('a finished round opens the interlude, and the interlude expiring starts the next round', async () => {
    await createRoom('WRD3', 2, 0, { rounds: 2, interludeMs: 20 })
    const stub = env.MATCH.getByName('WRD3')
    const a = await Seat.open('WRD3')
    await a.next('welcome')
    const b = await Seat.open('WRD3')
    await b.next('welcome')
    b.send({ t: 'ready', ready: true })
    await wait(20)
    a.send({ t: 'start' })
    await a.next('snapshot')
    const words = ['crane', 'slate', 'brick', 'gumbo', 'lymph', 'dwarf']
    for (const w of words) {
      a.send({ t: 'intent', intent: { type: 'guess', word: w } })
      await a.next('snapshot')
      b.send({ t: 'intent', intent: { type: 'guess', word: w } })
      await b.next('snapshot')
    }
    // snapshots arrive on their own schedule: read until the round is over
    let latest = view(a.latestSnapshot() ?? (await a.next('snapshot')))
    while (latest.phase === 'round') latest = view(await a.next('snapshot'))
    expect(latest.phase).toBe('interlude')
    expect(latest.lastRound!.answer).toMatch(/^[a-z]{5}$/)
    await wait(30)
    await runDurableObjectAlarm(stub)
    const next = view(await a.next('snapshot'))
    expect(next.phase).toBe('round')
    expect(next.round!.index).toBe(1)
  })

  it('a test bot plays when the knob is on', async () => {
    await createRoom('WRD4', 2, 1, { botDelayMs: 5 })
    const stub = env.MATCH.getByName('WRD4')
    const me = await openHost('WRD4')
    await me.next('snapshot')
    let botGuessed = false
    for (let i = 0; i < 10 && !botGuessed; i++) {
      await wait(10)
      await runDurableObjectAlarm(stub)
      const v = me.latestSnapshot()
      if (v && view(v).round?.boards[1]!.guesses.length) botGuessed = true
    }
    expect(botGuessed).toBe(true)
  })

  it('the open route refuses bots without the knob and healthz answers', async () => {
    const { matchFetch } = await import('@ayosage/match-core/worker')
    const res = await matchFetch(
      new Request('https://x/matches/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ players: 2, bots: 1 }) }),
      { ...env, TEST_KNOBS: undefined },
      { botsRequireTestKnobs: true },
    )
    expect(res.status).toBe(422)
    expect((await SELF.fetch('https://x/healthz')).status).toBe(200)
  })

  it('a guess that arrives twice uses one row', async () => {
    await createRoom('WRDX', 2, 0)
    const a = await Seat.open('WRDX')
    await a.next('welcome')
    const b = await Seat.open('WRDX')
    await b.next('welcome')
    b.send({ t: 'ready', ready: true })
    await wait(20)
    a.send({ t: 'start' })
    expect(view(await a.next('snapshot'))).toHaveProperty('now')
    const guess = { t: 'intent', intent: { type: 'guess', word: 'crane', round: 0, n: 0 } }
    a.send(guess)
    a.send(guess)
    expect(view(await a.next('snapshot')).round!.boards[0]!.guesses).toHaveLength(1)
    expect((await a.next('error')).code).toBe('STALE')
  })

  it('refuses bots added later to a room made without them', async () => {
    await createRoom('WRDY', 4, 0)
    const a = await Seat.open('WRDY')
    await a.next('welcome')
    a.send({ t: 'configure', players: 4, bots: 3 })
    expect((await a.next('error')).code).toBe('BAD_CONFIG')
  })
})
