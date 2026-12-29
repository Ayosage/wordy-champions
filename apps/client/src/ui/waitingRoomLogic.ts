/**
 * Pure model for the waiting room (no React, no store): what the host can do,
 * what the room is waiting for, and the invite link. Unit-tested directly.
 */

/** The `?join=CODE` deep link App.tsx already understands. */
export function inviteLink(origin: string, code: string): string {
  return `${origin}/?join=${code}`
}

/** Seats at the table meant for people. */
export function humanTarget(targetPlayers: number | null, botCount: number): number {
  return Math.max(0, (targetPlayers ?? 0) - botCount)
}

/** Fewest humans a match needs. Matches the object's own floor (`players.min`). */
export const MIN_HUMANS = 2

export type StartPlan =
  /** Not the host, or the table is not known yet: nothing to show. */
  | { kind: 'hidden' }
  /** The host is alone; `need` more people have to arrive before Start does anything. */
  | { kind: 'wait'; need: number }
  /** The host may start now; `fill` empty seats would be taken by bots. */
  | { kind: 'ready'; fill: number }

/**
 * Mirrors the match object. A room created with bots (local testing only, and
 * the object refuses them in production) still lets the host start alone and
 * lets bots take the empty seats. Every other room waits for real people: the
 * object drops the open seats at Start rather than filling them.
 */
export function startPlan(input: {
  isHost: boolean
  seated: number
  /** How many of the seated are connected right now; everyone, unless given. */
  present?: number
  targetPlayers: number | null
  botCount: number
}): StartPlan {
  const { isHost, seated, present = seated, targetPlayers, botCount } = input
  if (!isHost || targetPlayers === null) return { kind: 'hidden' }
  if (botCount > 0) return { kind: 'ready', fill: Math.max(0, targetPlayers - seated) }
  if (present < MIN_HUMANS) return { kind: 'wait', need: MIN_HUMANS - present }
  return { kind: 'ready', fill: 0 }
}

/**
 * How many will actually play if the host starts now: the people here, plus
 * every empty seat when the room was made with bots.
 */
export function startCount(seated: number, start: StartPlan): number {
  return start.kind === 'ready' ? seated + start.fill : seated
}

/** Most bots a table can hold: one seat stays for the host and one for each person already here. */
export function maxBots(targetPlayers: number, seated: number): number {
  return Math.max(0, targetPlayers - Math.max(1, seated))
}

/** "4 players, 1 bot": the table as a joiner reads it. */
export function tableSummary(targetPlayers: number, botCount: number): string {
  const bots = botCount === 0 ? 'no bots' : botCount === 1 ? '1 bot' : `${botCount} bots`
  return `${targetPlayers} players, ${bots}`
}

/** A seat's name, or Player N when it has none. */
export function seatLabel(names: readonly string[], seat: number): string {
  return names[seat] || `Player ${seat + 1}`
}

/** Ready as the server tells it: one entry per seat, or null from a server that does not ask for it. */
export type People = readonly { id: string; ready: boolean }[] | null

/** Seats the host is waiting for. The host needs no Ready, and somebody who is away cannot press it. */
export function notReady(people: People, connected: readonly boolean[]): number[] {
  return people ? connected.flatMap((here, i) => (i !== 0 && here && !people[i]?.ready ? [i] : [])) : []
}

/** "Waiting for Bea and Theo", or a count once there are more than two. */
export function waitingFor(slow: readonly number[], names: readonly string[]): string {
  return `Waiting for ${slow.length > 2 ? `${slow.length} people` : slow.map((i) => seatLabel(names, i)).join(' and ')}`
}
