import { expect, test } from 'claude-code/testing'

import type { Step, Task, TaskStatus } from '../types'
import { allocateCells, filledCells, segmentsWidth, terminalBar } from './terminalBar'
import type { Segment } from './terminalBar'

const step = (id: string, status: Step['status'], extra: Partial<Step> = {}): Step => ({ id, title: id, status, ...extra })
const task = (status: TaskStatus, phases: Step[][]): Task => ({
  id: 't',
  title: 'T',
  status,
  startedAt: 0,
  phases: phases.map((steps, i) => ({ title: `P${i}`, steps })),
})

const text = (segments: Segment[]): string => segments.map(s => s.text).join('')
const colorAt = (segments: Segment[], index: number): Segment | undefined => {
  let at = 0
  for (const s of segments) {
    if (index < at + s.text.length) return s
    at += s.text.length
  }

  return undefined
}

const PLAN = [
  [step('a', 'done'), step('b', 'done')],
  [step('c', 'done'), step('d', 'active'), step('e', 'pending'), step('f', 'pending')],
  [step('g', 'pending'), step('h', 'pending')],
]

test('capsules are proportional to step counts with one-cell gaps, the whole width is used', () => {
  for (const width of [14, 20, 30, 40]) {
    const bar = text(terminalBar(task('running', PLAN), { width }))
    expect([...bar].length).toBe(width)
    const capsules = bar.split(' ')
    expect(capsules.length).toBe(3)
    const [first, second, third] = capsules.map(c => c.length)
    expect(second).toBeGreaterThanOrEqual(first ?? 0)
    expect(first).toBeGreaterThanOrEqual(third ?? 0)
  }
  const bar = text(terminalBar(task('running', PLAN), { width: 32 })).split(' ')
  // 2 gap cells, 30 for 8 steps: 2/8, 4/8, 2/8 of 30 -> 7.5, 15, 7.5
  expect(bar.map(c => c.length)).toEqual([8, 15, 7])
})

test('every step keeps at least one cell and no capsule vanishes in a narrow bar', () => {
  expect(allocateCells([2, 4, 2], 12)).toEqual([3, 6, 3])
  expect(allocateCells([1, 1, 10], 14).every(w => w >= 1)).toBe(true)
  expect(allocateCells([1, 1, 10], 14).reduce((a, b) => a + b, 0)).toBe(14)
  expect(allocateCells([3, 3], 2)).toEqual([1, 1])
  const bar = text(terminalBar(task('running', PLAN), { width: 12 }))
  expect(bar.split(' ').every(c => c.length >= 1)).toBe(true)
})

test('fill: each phase fills its done fraction from the left, done steps removed in a revision still count', () => {
  expect(filledCells(10, 0, 4)).toBe(0)
  expect(filledCells(10, 4, 4)).toBe(10)
  expect(filledCells(10, 1, 4)).toBe(3)
  expect(filledCells(4, 1, 8)).toBe(1)
  expect(filledCells(4, 7, 8)).toBe(3)
  const bar = text(terminalBar(task('running', PLAN), { width: 32 })).split(' ')
  expect(bar[0]).toBe('█'.repeat(8))
  // second capsule: 1 of 4 done in 15 cells -> 4 filled, the active step's cell is ▓ (middle of step 2 of 4 -> cell 5)
  expect(bar[1]?.startsWith('████')).toBe(true)
  expect(bar[1]?.[5]).toBe('▓')
  expect(bar[2]).toBe('░'.repeat(7))
  const removed: Step[][] = [[step('a', 'done', { removedInRevision: true }), step('b', 'pending')]]
  expect(text(terminalBar(task('yourTurn', removed), { width: 8 }))).toContain('█')
})

test('the active step is marked with ▓ in the accent, awaiting and stalled in the warning colour', () => {
  const segments = terminalBar(task('running', PLAN), { width: 32 })
  const marks = segments.filter(s => s.text.includes('▓'))
  expect(marks).toHaveLength(1)
  expect(marks[0]?.color).toBe('permission')
  expect(segments.find(s => s.text.includes('█'))?.color).toBe('permission')
  expect(segments.find(s => s.text.includes('░'))?.color).toBe('inactive')
  const awaiting = terminalBar(task('awaitingInput', PLAN), { width: 32 })
  expect(awaiting.find(s => s.text.includes('▓'))?.color).toBe('warning')
})

test('done: every cell is filled in the success colour', () => {
  const all = PLAN.map(steps => steps.map(s => ({ ...s, status: 'done' as const })))
  const segments = terminalBar(task('done', all), { width: 32 })
  expect(text(segments).replace(/ /g, '')).toBe('█'.repeat(30))
  expect(segments.filter(s => s.text.trim() !== '').every(s => s.color === 'success')).toBe(true)
})

test('error: the capsule with the failed step is drawn in the error colour, others are not', () => {
  const phases = [
    [step('a', 'done'), step('b', 'done')],
    [step('c', 'done'), step('d', 'error'), step('e', 'pending')],
    [step('f', 'pending'), step('g', 'pending')],
  ]
  const segments = terminalBar(task('error', phases), { width: 30 })
  const widths = text(segments).split(' ').map(c => c.length)
  const secondStart = (widths[0] ?? 0) + 1
  for (let i = secondStart; i < secondStart + (widths[1] ?? 0); i += 1) expect(colorAt(segments, i)?.color).toBe('error')
  expect(colorAt(segments, 0)?.color).toBe('permission')
  expect(colorAt(segments, secondStart + (widths[1] ?? 0) + 1)?.color).toBe('inactive')
})

test('paused: everything is dim, nothing is coloured', () => {
  const segments = terminalBar(task('paused', PLAN), { width: 32 })
  expect(segments.filter(s => s.text.trim() !== '').every(s => s.dim === true && s.color === undefined)).toBe(true)
})

test('no plan: a thin strip of ░ of the same width', () => {
  const idle: Task = { id: 'n', title: 'Oturum', status: 'noPlan', phases: [], startedAt: 0 }
  const segments = terminalBar(idle, { width: 24 })
  expect(text(segments)).toBe('░'.repeat(24))
  expect(segmentsWidth(segments)).toBe(24)
  expect(segments[0]?.color).toBe('inactive')
})
