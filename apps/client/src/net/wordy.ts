import type { ClientEnvelope, ServerEnvelope } from '@ayosage/match-core/envelope'
import { MatchSocket, httpOrigin, wsUrl } from '@ayosage/match-core/client'
import { useWordyStore, type WordyView } from '../store'
import { linkStorage, tokenStorage } from './tokenStorage'

/** The Worker's origin. http(s) for the create/lookup calls; the socket url is derived from it. */
const SERVER_ORIGIN: string = import.meta.env.VITE_SERVER_URL ?? 'http://localhost:8787'
const HTTP = httpOrigin(SERVER_ORIGIN)

type Hello = Extract<ClientEnvelope, { t: 'hello' }>

let socket: MatchSocket | null = null
let currentCode: string | null = null
/** Bumped by every create, join and leave, so a background reconnect knows it has been overtaken. */
let attemptId = 0

/** The object refused to seat us; `code` is the protocol error code. */
class JoinRefused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

function param(name: string): string | null {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get(name)
}

function numberParam(name: string): number | undefined {
  const raw = param(name)
  if (raw === null) return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

/** Test knobs ride in the create body; the Worker ignores them unless TEST_KNOBS=1. */
export async function createWordyMatch(players: number, bots: number): Promise<void> {
  attemptId++
  useWordyStore.getState().setStatus('connecting')
  const knobs: Record<string, number> = {}
  for (const k of ['seed', 'rounds', 'roundMs', 'interludeMs'] as const) {
    const v = numberParam(k)
    if (v !== undefined) knobs[k] = v
  }
  const res = await fetch(`${HTTP}/matches/open`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ players, bots, knobs }),
  })
  if (res.status !== 201) {
    let detail = `create failed (${res.status})`
    try {
      const body = (await res.json()) as { error?: string }
      if (body.error) detail = body.error
    } catch {
      // keep the status text
    }
    throw new JoinRefused('CREATE_FAILED', detail)
  }
  const { code } = (await res.json()) as { code: string }
  await enterRoom(code, { t: 'hello' })
}

/** ?join=CODE from a launch link: normalized room code, or null. */
export function launchJoinCode(search: string): string | null {
  const raw = new URLSearchParams(search).get('join')?.trim().toUpperCase() ?? ''
  return /^[A-Z0-9]{1,12}$/.test(raw) ? raw : null
}

/** Longest name the server takes, in UTF-16 units; one emoji can be eleven of them. */
const MAX_NAME_UNITS = 64
const MAX_NAME_CHARS = 20

/** ?name= from a join link: who to show at the table. Cut by whole characters, so an emoji is never split. */
export function launchName(search: string): string | undefined {
  const raw = new URLSearchParams(search).get('name') ?? ''
  // control and text-direction characters could garble the other names on the table
  const clean = raw.replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, '').trim()
  let name = ''
  let count = 0
  for (const { segment } of new Intl.Segmenter().segment(clean)) {
    if (count === MAX_NAME_CHARS || name.length + segment.length > MAX_NAME_UNITS) break
    name += segment
    count++
  }
  // a name of nothing but invisible characters would leave a blank seat
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(name) ? name.trim() : undefined
}

/** One sentence for the lobby's error line. */
export function describeJoinError(e: unknown): string {
  const err = e as { code?: unknown; message?: unknown } | null
  const code = err?.code
  const message = typeof err?.message === 'string' ? err.message : ''
  if (code === 'FULL') return 'That match is full.'
  if (code === 'REMOVED') return REMOVED_MESSAGE
  if (code === 'NOT_WAITING') return 'That match has already started.'
  if (code === 'BUSY') return 'Too many tries. Wait a minute and try again.'
  if (code === 'CREATE_FAILED') return `Could not create the match: ${message}`
  if (code === 'NOT_FOUND' || /not found|no such match/i.test(message)) {
    return 'No match with that code. Check the four letters and try again.'
  }
  return 'Could not reach the game server. Check your connection and try again.'
}

/** The server closes a person's oldest tab with this once they have too many. */
const OPENED_ELSEWHERE = 4000
const REMOVED_MESSAGE = 'The host removed you from the room.'

/** Shown when a `?join=` link points at a room that has ended or expired. */
export const DEAD_LINK_MESSAGE = 'That match has ended or the link has expired.'

export async function joinWordyMatch(code: string): Promise<void> {
  attemptId++
  useWordyStore.getState().setStatus('connecting')
  const c = code.toUpperCase()
  // The personal Steward link carries ?seat=<token>; App strips the query right after calling us, so read it now.
  const seatToken = param('seat')
  const displayName = launchName(typeof window === 'undefined' ? '' : window.location.search)
  const probe = await fetch(`${HTTP}/matches/${c}`)
  if (probe.status === 404) throw new JoinRefused('NOT_FOUND', 'no such match (404)')
  if (probe.status === 429) throw new JoinRefused('BUSY', 'too many tries')
  if (!probe.ok) throw new Error(`lobby lookup failed (${probe.status})`)
  // this tab may already hold a seat here: take it back rather than sitting down twice
  const saved = seatToken ? null : tokenStorage.getFor(c)
  if (saved) {
    try {
      return await enterRoom(c, { t: 'hello', token: saved })
    } catch (e) {
      // the old seat is gone, or the host took it back: this is them asking to join, so sit down anew
      if (!(e instanceof JoinRefused) || !['BAD_TOKEN', 'REMOVED'].includes(e.code)) throw e
      tokenStorage.clearFor(c)
    }
  }
  const link = { ...(seatToken ? { seatToken } : {}), ...(displayName ? { displayName } : {}) }
  await enterRoom(c, { t: 'hello', ...link })
  // the address bar is cleaned, and a seat given up while away has to come back to the same person
  linkStorage.setFor(c, link)
}

export interface ReconnectOptions {
  attempts?: number
  delayMs?: number
}

/** A match this browser still holds a seat in. */
export function hasSavedMatch(): boolean {
  return tokenStorage.getAny() !== null
}

/**
 * Resume via a persisted token. The server holds a seat for ten minutes, so
 * the retries cover that; the token is only thrown away when the server says
 * the room or the seat is gone, never because the network was down.
 */
let removed = false
export async function reconnectWordy({ attempts = 65, delayMs = 400 }: ReconnectOptions = {}): Promise<boolean> {
  const saved = tokenStorage.getAny()
  if (!saved) return false
  const mine = ++attemptId
  useWordyStore.getState().setStatus('reconnecting')
  let delay = delayMs
  removed = false
  for (let attempt = 1; ; attempt++) {
    try {
      // the socket cannot tell a missing room from a missing network, so ask first
      const probe = await fetch(`${HTTP}/matches/${saved.roomId}`)
      if (mine !== attemptId) return false
      if (probe.status === 404) throw new JoinRefused('NOT_FOUND', 'no such match (404)')
      if (!probe.ok) throw new Error(`lobby lookup failed (${probe.status})`)
      const { phase } = (await probe.json()) as { phase?: string }
      try {
        await enterRoom(saved.roomId, { t: 'hello', token: saved.token }, mine)
      } catch (e) {
        // away too long and the seat was given up, but the room is still filling: sit down again
        if (!(e instanceof JoinRefused) || e.code !== 'BAD_TOKEN' || phase !== 'waiting' || mine !== attemptId) throw e
        await enterRoom(saved.roomId, { t: 'hello', ...linkStorage.getFor(saved.roomId) }, mine)
      }
      return true
    } catch (e) {
      if (mine !== attemptId) return false
      if (e instanceof JoinRefused) {
        tokenStorage.clearFor(saved.roomId)
        removed = e.code === 'REMOVED'
        break
      }
      if (attempt >= attempts) break
      await new Promise((resolve) => setTimeout(resolve, delay))
      if (mine !== attemptId) return false
      delay = Math.min(10_000, delay * 2)
    }
  }
  useWordyStore.getState().reset()
  return false
}

/** Reconnect, and say what happened when it does not work. */
export async function rejoinMatch(): Promise<void> {
  const store = () => useWordyStore.getState()
  if ((await reconnectWordy()) || store().status !== 'idle') return
  store().setToast(removed ? REMOVED_MESSAGE : hasSavedMatch() ? 'The connection to your match was lost.' : 'That match has ended.')
  store().setStatus('error')
}

export function sendGuess(word: string): void {
  const { view, seat, sending, setSending } = useWordyStore.getState()
  if (sending) return
  const n = seat === null ? undefined : view?.round?.boards[seat]?.guesses.length
  setSending(true)
  // `now` marks a server that knows these fields; an older one refuses a guess that carries them
  socket?.send({ t: 'intent', intent: { type: 'guess', word, ...(view?.round && n !== undefined && view.now !== undefined ? { round: view.round.index, n } : {}) } })
}

/** Host only, while waiting: resize the table. */
export function configureLobby(players: number, bots: number): void {
  socket?.send({ t: 'configure', players, bots })
}

/** Host only, while waiting: start with the people present. */
export function startMatch(): void {
  socket?.send({ t: 'start' })
}

/** While waiting: ready, or not after all. */
export function setReady(ready: boolean): void {
  socket?.send({ t: 'ready', ready })
}

/** Host only, while waiting: send somebody away. */
export function removePlayer(id: string): void {
  socket?.send({ t: 'remove', id })
}

export function leaveMatch(): void {
  attemptId++
  const saved = useWordyStore.getState().status === 'reconnecting' ? tokenStorage.getAny() : null
  if (saved) tokenStorage.clearFor(saved.roomId)
  if (currentCode) tokenStorage.clearFor(currentCode)
  socket?.close()
  socket = null
  currentCode = null
  useWordyStore.getState().reset()
}

async function enterRoom(code: string, hello: Hello, reconnectId?: number): Promise<void> {
  const s = new MatchSocket()
  const store = () => useWordyStore.getState()
  let welcomed = false
  const welcome = new Promise<void>((resolve, reject) => {
    s.onMessage((m) => {
      if (welcomed) return
      if (m.t === 'welcome') {
        // overtaken while dialling: the player has moved on
        if (reconnectId !== undefined && reconnectId !== attemptId) return reject(new Error('superseded'))
        welcomed = true
        tokenStorage.setFor(code, m.token)
        store().setJoined(code)
        store().setSeat(m.seat)
        if (reconnectId !== undefined) store().setStatus('reconnecting')
        resolve()
      } else if (m.t === 'error') {
        reject(new JoinRefused(m.code, m.message))
      }
    })
    s.onClose((c) => {
      if (!welcomed) reject(new Error(`socket closed before welcome (${c})`))
    })
  })
  welcome.catch(() => undefined)
  s.onMessage((m) => {
    if (welcomed) handleMessage(m)
  })
  s.onClose((c) => {
    if (socket !== s) return
    if (store().status === 'ended' || store().status === 'idle') return
    if (c === OPENED_ELSEWHERE) {
      // too many tabs on one seat: coming back would only push out the next one
      leaveMatch()
      store().setToast('This game is open in another tab.')
      store().setStatus('error')
      return
    }
    void rejoinMatch()
  })
  try {
    await s.connect(wsUrl(SERVER_ORIGIN, code), hello)
    await welcome
  } catch (e) {
    s.close()
    throw e
  }
  const previous = socket
  socket = s
  currentCode = code
  if (previous && previous !== s) previous.close()
}

function handleMessage(m: ServerEnvelope): void {
  const store = useWordyStore.getState()
  switch (m.t) {
    case 'lobby':
      store.setLobby(m.seats, m.connected, m.targetPlayers, m.botCount, m.seatNames)
      if (m.phase === 'waiting') store.setStatus('waiting')
      break
    case 'people':
      store.setPeople(m.people)
      break
    case 'snapshot':
      store.ingestSnapshot(m.seq, m.view as WordyView)
      break
    case 'error':
      if (m.code === 'REMOVED') {
        // the seat is gone, so do not try to win it back
        leaveMatch()
        store.setToast(m.message)
        store.setStatus('error')
        break
      }
      // a double tap: the first copy counted, so there is nothing to tell the player
      if (m.code === 'STALE') store.setSending(false)
      else store.ruleError(m.message)
      break
    case 'ended':
      if (currentCode) tokenStorage.clearFor(currentCode)
      store.setEnded(m.reason, m.winner)
      break
    case 'welcome':
      store.setSeat(m.seat)
      break
  }
}
