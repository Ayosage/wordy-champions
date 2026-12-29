import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWordyStore } from '../src/store'
import { linkStorage, tokenStorage } from '../src/net/tokenStorage'
import { configureLobby, createWordyMatch, describeJoinError, joinWordyMatch, launchName, reconnectWordy, rejoinMatch, sendGuess, startMatch } from '../src/net/wordy'
import { FakeWs } from './fakeWs'

const lobby = () => ({ phase: 'waiting', seats: ['seat-0'], connected: [true], targetPlayers: 4, botCount: 0, seatNames: [] })
const calls: { url: string; init?: RequestInit }[] = []
function stubFetch(routes: Record<string, () => Response>) {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const key = `${init?.method ?? 'GET'} ${new URL(url).pathname}`
    return routes[key]?.() ?? new Response('not found', { status: 404 })
  })
}
function welcomeAll(seat = 0, token = 'tok-1') {
  FakeWs.script = (ws) => {
    ws.open()
    ws.receive({ t: 'welcome', seat, token })
  }
}
const emptyBoard = { guesses: [], solved: false, failed: false, solveMs: null }
const view = (phase = 'round') => ({
  you: 0, players: 2, rounds: 6, roundsPlayed: 0, phase, interludeUntil: null, lastRound: null, winner: null,
  round: { index: 0, startedAt: 0, endsAt: 180_000, boards: { 0: emptyBoard, 1: emptyBoard } },
  totals: { 0: { points: 0, guesses: 0, solves: 0, lastSolveAt: null }, 1: { points: 0, guesses: 0, solves: 0, lastSolveAt: null } },
})

beforeEach(() => {
  useWordyStore.getState().reset()
  tokenStorage.clearFor('ROOM1')
  tokenStorage.clearFor('old-room')
  FakeWs.reset()
  calls.length = 0
  vi.stubGlobal('WebSocket', FakeWs)
  stubFetch({
    'POST /matches/open': () => Response.json({ code: 'ROOM1', joinUrl: 'http://x/?join=ROOM1' }, { status: 201 }),
    'GET /matches/ROOM1': () => Response.json(lobby()),
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('wordy net', () => {
  it('createWordyMatch opens a room, dials it, and persists the token', async () => {
    welcomeAll()
    await createWordyMatch(4, 0)
    expect(calls[0]?.url).toMatch(/\/matches\/open$/)
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ players: 4, bots: 0, knobs: {} })
    expect(useWordyStore.getState()).toMatchObject({ roomId: 'ROOM1', seat: 0, status: 'waiting' })
    expect(tokenStorage.getFor('ROOM1')).toBe('tok-1')
  })
  it('lobby, snapshot, error and ended messages land in the store', async () => {
    welcomeAll()
    await createWordyMatch(2, 0)
    FakeWs.last.receive({ t: 'lobby', ...lobby(), seats: ['seat-0', 'seat-1'], connected: [true, true] })
    expect(useWordyStore.getState().seats).toEqual(['seat-0', 'seat-1'])
    FakeWs.last.receive({ t: 'snapshot', seq: 0, view: view() })
    expect(useWordyStore.getState().status).toBe('playing')
    FakeWs.last.receive({ t: 'error', code: 'NOT_A_WORD', message: 'That is not in the word list.' })
    expect(useWordyStore.getState().toast).toBe('That is not in the word list.')
    expect(useWordyStore.getState().shake).toBe(1)
    FakeWs.last.receive({ t: 'ended', reason: 'win', winner: 1 })
    expect(useWordyStore.getState().status).toBe('ended')
    expect(tokenStorage.getFor('ROOM1')).toBeNull()
  })
  it('sendGuess, configureLobby and startMatch go out as envelopes', async () => {
    welcomeAll()
    await createWordyMatch(2, 0)
    sendGuess('crane')
    configureLobby(3, 0)
    startMatch()
    expect(FakeWs.last.sentMessages().slice(1)).toEqual([
      { t: 'intent', intent: { type: 'guess', word: 'crane' } },
      { t: 'configure', players: 3, bots: 0 },
      { t: 'start' },
    ])
  })
  it('joinWordyMatch probes the lobby and carries ?seat= into hello', async () => {
    vi.stubGlobal('window', { location: { search: '?join=ROOM1&seat=st_x' } })
    welcomeAll(1)
    await joinWordyMatch('room1')
    expect(FakeWs.last.sentMessages()[0]).toEqual({ t: 'hello', seatToken: 'st_x' })
    let err: unknown
    try {
      await joinWordyMatch('ZZZZ')
    } catch (e) {
      err = e
    }
    expect(describeJoinError(err)).toMatch(/No match with that code/)
  })
  it('reconnectWordy retries then clears a dead token', async () => {
    tokenStorage.setFor('old-room', 'old-tok')
    FakeWs.script = (ws) => ws.close(1006)
    expect(await reconnectWordy({ attempts: 2, delayMs: 0 })).toBe(false)
    expect(tokenStorage.getFor('old-room')).toBeNull()
    expect(useWordyStore.getState().status).toBe('idle')
  })
})

describe('staying in the match', () => {
  const marked = { guesses: [{ word: 'crane', marks: ['miss', 'miss', 'miss', 'miss', 'miss'] }], solved: false, failed: false, solveMs: null }
  it('takes the first snapshot after a reconnect even when nothing moved', async () => {
    welcomeAll()
    await createWordyMatch(2, 0)
    FakeWs.last.receive({ t: 'snapshot', seq: 4, view: view() })
    expect(await reconnectWordy({ attempts: 1, delayMs: 0 })).toBe(true)
    expect(useWordyStore.getState().status).toBe('reconnecting')
    FakeWs.last.receive({ t: 'snapshot', seq: 4, view: view() })
    expect(useWordyStore.getState().status).toBe('playing')
  })
  it('keeps the seat token when the network is down, and drops it when the room is gone', async () => {
    tokenStorage.setFor('ROOM1', 'tok')
    FakeWs.script = (ws) => ws.close(1006)
    expect(await reconnectWordy({ attempts: 2, delayMs: 0 })).toBe(false)
    expect(tokenStorage.getFor('ROOM1')).toBe('tok')
    stubFetch({})
    expect(await reconnectWordy({ attempts: 2, delayMs: 0 })).toBe(false)
    expect(tokenStorage.getFor('ROOM1')).toBeNull()
  })
  it('a background reconnect gives way to a match the player opens', async () => {
    tokenStorage.setFor('old-room', 'tok')
    stubFetch({
      'POST /matches/open': () => Response.json({ code: 'ROOM1' }, { status: 201 }),
      'GET /matches/old-room': () => new Response('down', { status: 503 }),
    })
    const old = reconnectWordy({ attempts: 5, delayMs: 5 })
    welcomeAll()
    await createWordyMatch(2, 0)
    expect(await old).toBe(false)
    expect(useWordyStore.getState()).toMatchObject({ roomId: 'ROOM1', status: 'waiting' })
  })
  it('a new room starts clean, so its first snapshot is not taken for an old one', async () => {
    useWordyStore.setState({ roomId: 'PAST', seq: 40, view: view() as never })
    welcomeAll()
    await createWordyMatch(2, 0)
    expect(useWordyStore.getState().view).toBeNull()
    FakeWs.last.receive({ t: 'snapshot', seq: 0, view: view() })
    expect(useWordyStore.getState().status).toBe('playing')
  })
  it('follows the seat the server says is ours', async () => {
    welcomeAll(2)
    await createWordyMatch(4, 0)
    FakeWs.last.receive({ t: 'welcome', seat: 1, token: 'tok-1' })
    expect(useWordyStore.getState().seat).toBe(1)
    FakeWs.last.receive({ t: 'snapshot', seq: 0, view: view() })
    expect(useWordyStore.getState().seat).toBe(0)
  })
  it('sends a guess once however fast Enter is pressed, and says which row it is for', async () => {
    welcomeAll()
    await createWordyMatch(2, 0)
    FakeWs.last.receive({ t: 'snapshot', seq: 0, view: { ...view(), now: Date.now() } })
    sendGuess('crane')
    sendGuess('crane')
    expect(FakeWs.last.sentMessages().slice(1)).toEqual([{ t: 'intent', intent: { type: 'guess', word: 'crane', round: 0, n: 0 } }])
    const next = view()
    FakeWs.last.receive({ t: 'snapshot', seq: 1, view: { ...next, round: { ...next.round, boards: { 0: marked, 1: emptyBoard } } } })
    expect(useWordyStore.getState().sending).toBe(false)
  })
  it('measures the server clock', async () => {
    welcomeAll()
    await createWordyMatch(2, 0)
    FakeWs.last.receive({ t: 'snapshot', seq: 0, view: { ...view(), now: Date.now() + 240_000 } })
    expect(Math.round(useWordyStore.getState().clockOffset / 1000)).toBe(240)
  })
})

describe('coming back to a room', () => {
  const refuseTokens = () => {
    FakeWs.script = (ws) => {
      ws.open()
      const hello = ws.sentMessages()[0] as { token?: string }
      ws.receive(hello.token ? { t: 'error', code: 'BAD_TOKEN', message: 'token invalid or expired' } : { t: 'welcome', seat: 1, token: 'tok-2' })
    }
  }
  it('the invite link in a tab that already has a seat takes that seat back', async () => {
    tokenStorage.setFor('ROOM1', 'tok-1')
    welcomeAll(0)
    await joinWordyMatch('ROOM1')
    expect(FakeWs.last.sentMessages()[0]).toEqual({ t: 'hello', token: 'tok-1' })
  })
  it('the invite link still works when the old seat is gone', async () => {
    tokenStorage.setFor('ROOM1', 'old')
    refuseTokens()
    await joinWordyMatch('ROOM1')
    expect(tokenStorage.getFor('ROOM1')).toBe('tok-2')
  })
  it('a new seat after a long time away is still the same person', async () => {
    linkStorage.setFor('ROOM1', { seatToken: 'st_ana', displayName: 'Ana' })
    tokenStorage.setFor('ROOM1', 'old')
    stubFetch({ 'GET /matches/ROOM1': () => Response.json(lobby()) })
    refuseTokens()
    expect(await reconnectWordy({ attempts: 1 })).toBe(true)
    expect(FakeWs.last.sentMessages()[0]).toEqual({ t: 'hello', seatToken: 'st_ana', displayName: 'Ana' })
  })
  it('somebody the host removed while they were away is told so, and does not sit down again', async () => {
    tokenStorage.setFor('ROOM1', 'old')
    stubFetch({ 'GET /matches/ROOM1': () => Response.json(lobby()) })
    FakeWs.script = (ws) => {
      ws.open()
      ws.receive({ t: 'error', code: 'REMOVED', message: 'The host removed you from the room.' })
    }
    await rejoinMatch()
    expect(FakeWs.instances).toHaveLength(1)
    expect(useWordyStore.getState().toast).toBe('The host removed you from the room.')
    expect(tokenStorage.getAny()).toBeNull()
  })
  it('a tab closed for a newer one says so and stays closed', async () => {
    tokenStorage.setFor('ROOM1', 'tok-1')
    stubFetch({ 'GET /matches/ROOM1': () => Response.json(lobby()) })
    welcomeAll(0)
    await joinWordyMatch('ROOM1')
    const before = FakeWs.instances.length
    FakeWs.last.receive({ t: 'lobby', ...lobby() })
    FakeWs.last.close(4000)
    await new Promise((r) => setTimeout(r, 10))
    expect(FakeWs.instances).toHaveLength(before)
    expect(useWordyStore.getState().toast).toBe('This game is open in another tab.')
  })
  it('somebody removed can join again on purpose', async () => {
    tokenStorage.setFor('ROOM1', 'old')
    stubFetch({ 'GET /matches/ROOM1': () => Response.json(lobby()) })
    FakeWs.script = (ws) => {
      ws.open()
      const hello = ws.sentMessages()[0] as { token?: string }
      ws.receive(hello.token ? { t: 'error', code: 'REMOVED', message: 'x' } : { t: 'welcome', seat: 1, token: 'tok-2' })
    }
    await joinWordyMatch('ROOM1')
    expect(tokenStorage.getFor('ROOM1')).toBe('tok-2')
  })
  it('a seat given up while the room still waits is replaced by a new one', async () => {
    tokenStorage.setFor('ROOM1', 'old')
    refuseTokens()
    expect(await reconnectWordy({ attempts: 1, delayMs: 0 })).toBe(true)
    expect(tokenStorage.getFor('ROOM1')).toBe('tok-2')
  })
  it('Rejoin says so when the match is gone', async () => {
    tokenStorage.setFor('ROOM1', 'old')
    stubFetch({})
    await rejoinMatch()
    expect(useWordyStore.getState()).toMatchObject({ status: 'error', toast: 'That match has ended.' })
  })
})

describe('an older server', () => {
  it('is not sent fields it would refuse', async () => {
    welcomeAll()
    await createWordyMatch(2, 0)
    FakeWs.last.receive({ t: 'snapshot', seq: 0, view: view() })
    sendGuess('crane')
    expect(FakeWs.last.sentMessages().at(-1)).toEqual({ t: 'intent', intent: { type: 'guess', word: 'crane' } })
  })
})

describe('the name in a join link', () => {
  const join = async (search: string) => {
    vi.stubGlobal('window', { location: { search } })
    welcomeAll()
    await joinWordyMatch('ROOM1')
    return FakeWs.last.sentMessages()[0]
  }
  it('goes to the table', async () => {
    expect(await join('?join=ROOM1&name=%20Ana%20')).toEqual({ t: 'hello', displayName: 'Ana' })
    expect(launchName('?name=' + encodeURIComponent('שלום 你好'))).toBe('שלום 你好')
  })
  it('goes along with a seat', async () => {
    expect(await join('?join=ROOM1&seat=st_x&name=Ana')).toEqual({ t: 'hello', seatToken: 'st_x', displayName: 'Ana' })
  })
  it('is left out when blank', async () => {
    expect(await join('?join=ROOM1&name=%20')).toEqual({ t: 'hello' })
    expect(launchName('?name=%00%E2%80%AE')).toBeUndefined()
    expect(launchName('?name=%E2%80%8B')).toBeUndefined()
  })
  it('is cut to 20 characters without splitting an emoji', () => {
    expect(launchName(`?name=${'a'.repeat(100)}`)).toBe('a'.repeat(20))
    expect(launchName(`?name=${encodeURIComponent('🎲'.repeat(30))}`)).toBe('🎲'.repeat(20))
  })
  it('never passes the 64 units the server takes, whole characters only', () => {
    const family = '👨‍👩‍👧‍👦'
    expect(launchName(`?name=${encodeURIComponent(family.repeat(20))}`)).toBe(family.repeat(5))
  })
  it('is not sent when taking a seat back', async () => {
    tokenStorage.setFor('ROOM1', 'tok-9')
    expect(await join('?join=ROOM1&name=Ana')).toEqual({ t: 'hello', token: 'tok-9' })
  })
})
