// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const net = vi.hoisted(() => ({ leaveMatch: vi.fn(), sendGuess: vi.fn() }))
vi.mock('../src/net/wordy', () => net)
import { useWordyStore } from '../src/store'
import { Round } from '../src/ui/Round'

const board = { guesses: [], solved: false, failed: false, solveMs: null }
const total = { points: 0, guesses: 0, solves: 0, lastSolveAt: null }
let root: Root
const leave = () => document.querySelector<HTMLButtonElement>('[data-testid="leave-match"]')!
const key = (k: string) => act(() => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })))
const click = (detail = 1) => act(() => void leave().dispatchEvent(new MouseEvent('click', { bubbles: true, detail })))

beforeEach(() => {
  useWordyStore.getState().reset()
  useWordyStore.setState({ seat: 0, status: 'playing', view: {
    you: 0, players: 2, rounds: 6, roundsPlayed: 0, phase: 'round', interludeUntil: null, lastRound: null, winner: null,
    round: { index: 0, startedAt: 0, endsAt: Date.now() + 60_000, boards: { 0: board, 1: board } }, totals: { 0: total, 1: total },
  } as never })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  act(() => root.render(<Round />))
})
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.clearAllMocks() })

describe('typing after touching Leave match', () => {
  it('still types, and Enter plays the word instead of leaving', () => {
    act(() => leave().focus())
    click()
    for (const c of 'crane') key(c)
    expect(useWordyStore.getState().draft).toBe('crane')
    key('Enter')
    expect(net.sendGuess).toHaveBeenCalledWith('crane')
    expect(net.leaveMatch).not.toHaveBeenCalled()
  })
  it('Enter on Leave match itself is not a guess', () => {
    act(() => leave().focus())
    key('Enter')
    expect(useWordyStore.getState().toast).toBeNull()
  })
  it('a double click does not confirm', () => {
    click()
    click(2)
    expect(net.leaveMatch).not.toHaveBeenCalled()
    click()
    expect(net.leaveMatch).toHaveBeenCalledOnce()
  })
})
