import { expect, test } from 'claude-code/testing'

import { checkModelAction, initialState, progress, reduce } from './engine'
import type { CoreEvent, CoreState, ModelAction } from './engine'
import { parsePlan } from './plan'
import type { ParsedPlan } from './plan'

// "Honest fill": done / total never goes down, except when a plan revision adds steps (then the
// "+N" badge is set). Checked over a scripted sequence and over many seeded random sequences.

function mustPlan(lines: string[]): ParsedPlan {
  const plan = parsePlan(lines.join('\n'))
  if (plan === null) throw new Error('expected a plan')

  return plan
}

const ratio = (state: CoreState): number => {
  const { doneSteps, totalSteps } = progress(state.task)

  return totalSteps === 0 ? 0 : doneSteps / totalSteps
}

type Check = { event: CoreEvent; before: CoreState; after: CoreState }

/** The invariants after one event; returns a description of the first one broken, or null. */
function broken({ event, before, after }: Check): string | null {
  const a = before.task
  const b = after.task
  if (a === null || b === null) return null
  // A new task (plan with no shared title, or after done / clear) starts again from zero: not a fill.
  if (a.id !== b.id) return null
  const was = progress(a)
  const is = progress(b)
  const added = b.addedBadge !== undefined && b.addedBadge.at === event.at && b.addedBadge.count > 0
  if (is.doneSteps < was.doneSteps) return `done steps went ${was.doneSteps} -> ${is.doneSteps} on ${event.type}`
  if (ratio(after) < ratio(before) - 1e-12 && !added) return `fill went ${ratio(before)} -> ${ratio(after)} on ${event.type} without a "+" badge`
  if (added) {
    const marked = b.phases.flatMap(phase => phase.steps).filter(step => step.addedInRevision === event.at).length
    if (marked !== b.addedBadge?.count) return 'badge count differs from the steps marked addedInRevision'
  }
  if (a.status === 'done' && b.status !== 'done') return `a done task changed status on ${event.type}`
  if (b.status === 'done' && is.doneSteps !== is.totalSteps) return 'done with open steps'

  return null
}

function lcg(seed: number): () => number {
  let s = seed >>> 0

  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0

    return s / 2 ** 32
  }
}

const TITLES = ['Oku', 'Çiz', 'Yaz', 'Dene', 'Bitir', 'Yayınla', 'Temizle', 'Belgele']

test('scripted: spawns, reports, retries, turn ends, ticks and revisions never lower the fill, except a revision that adds steps', () => {
  const base = mustPlan(['# G', '## A', '- Oku', '- Çiz', '## B', '- Yaz', '- Dene'])
  const grown = mustPlan(['# G', '## A', '- Oku', '- Çiz', '- Yeni bir', '## B', '- Yaz', '- Dene', '- Yeni iki'])
  const shrunk = mustPlan(['# G', '## A', '- Çiz', '## B', '- Yaz', '- Dene'])
  const events: CoreEvent[] = [
    { type: 'plan', plan: base, at: 1 },
    { type: 'spawn', agentId: 'a1', description: 'Oku', subagentType: 'x', at: 2 },
    { type: 'report', agentId: 'a1', status: 'failed', at: 3 },
    { type: 'turnComplete', isAborted: false, at: 4 },
    { type: 'turnStart', at: 5 },
    { type: 'spawn', agentId: 'a2', description: 'Oku', subagentType: 'x', at: 6 },
    { type: 'report', agentId: 'a2', status: 'completed', at: 7 },
    { type: 'spawn', agentId: 'a3', description: 'Çiz', subagentType: 'x', at: 8 },
    { type: 'tick', at: 200_000, stallMs: 60_000, lastPhaseStallMs: 30_000 },
    { type: 'report', agentId: 'a3', status: 'stopped', at: 9 },
    { type: 'turnComplete', isAborted: true, at: 10 },
    { type: 'plan', plan: shrunk, at: 11 },
    { type: 'plan', plan: grown, at: 12 },
    { type: 'restore', at: 13, alive: [], resumed: true },
    { type: 'spawn', agentId: 'a4', description: 'Çiz', subagentType: 'x', at: 14 },
    { type: 'report', agentId: 'a4', status: 'completed', at: 15 },
  ]
  let state = initialState()
  const ratios: number[] = []
  for (const event of events) {
    const before = state
    state = reduce(before, event)
    expect(broken({ event, before, after: state })).toBeNull()
    ratios.push(ratio(state))
  }
  // The one drop is the growing revision: 2 of 4 done becomes 2 of 7... and it carries the badge.
  const drops = ratios.flatMap((value, i) => (i > 0 && value < (ratios[i - 1] ?? 0) - 1e-12 ? [i] : []))
  expect(drops).toEqual([12])
})

function randomAction(next: () => number): ModelAction {
  const pick = Math.floor(next() * 5)
  const status = (['active', 'done', 'failed'] as const)[Math.floor(next() * 3)] ?? 'active'
  if (pick === 0) return { kind: 'start' }
  if (pick === 1) return { kind: 'next' }
  if (pick === 2) return { kind: 'finish' }

  return { kind: 'set', step: next() < 0.5 ? Math.floor(next() * 8) + 1 : (TITLES[Math.floor(next() * TITLES.length)] ?? 'Oku'), status }
}

function randomPlan(next: () => number): ParsedPlan {
  const titles = TITLES.filter(() => next() < 0.6)
  const list = titles.length === 0 ? ['Oku'] : titles
  const lines = ['# Plan', '## A']
  list.forEach((title, i) => {
    if (i === Math.ceil(list.length / 2)) lines.push('## B')
    lines.push(`- ${title}`)
  })

  return mustPlan(lines)
}

function randomEvent(next: () => number, state: CoreState, at: number, ids: { n: number }): CoreEvent {
  const kind = Math.floor(next() * 14)
  const running = state.agents.filter(agent => agent.status === 'running')
  const description = next() < 0.8 ? (TITLES[Math.floor(next() * TITLES.length)] ?? 'Oku') : 'yardımcı iş'
  const status = (['completed', 'failed', 'stopped'] as const)[Math.floor(next() * 3)] ?? 'completed'
  switch (kind) {
    case 0:
    case 1:
    case 2:
      return { type: 'spawn', agentId: `a${ids.n++}`, description, subagentType: 'x', at }
    case 3:
    case 4:
    case 5: {
      const target = running[Math.floor(next() * running.length)]

      return target === undefined ? { type: 'tool', label: 'Read', at } : { type: 'report', agentId: target.agentId, status, at }
    }
    case 6:
      return { type: 'turnComplete', isAborted: next() < 0.4, at }
    case 7:
      return { type: 'turnStart', at }
    case 8:
      return { type: 'tick', at: at + 500_000, stallMs: 60_000, lastPhaseStallMs: 30_000 }
    case 9:
      return { type: 'awaitingInput', on: next() < 0.5, at }
    case 10:
      return { type: 'restore', at, alive: running.filter(() => next() < 0.5).map(agent => agent.agentId), resumed: next() < 0.5 }
    case 11:
      return { type: 'modelStep', action: randomAction(next), at }
    case 12:
      return { type: 'modelPlan', plan: randomPlan(next), at }
    default:
      return { type: 'plan', plan: randomPlan(next), at }
  }
}

test('random sequences (seeded): the fill only ever drops when a revision adds steps', () => {
  let revisions = 0
  let drops = 0
  for (let seed = 1; seed <= 400; seed++) {
    const next = lcg(seed)
    const ids = { n: 0 }
    let state = reduce(initialState(), { type: 'plan', plan: randomPlan(next), at: 1 })
    for (let at = 2; at < 70; at++) {
      const event = randomEvent(next, state, at, ids)
      const before = state
      state = reduce(before, event)
      const problem = broken({ event, before, after: state })
      expect(problem, `seed ${seed}, event ${at} (${event.type}): ${problem ?? ''}`).toBeNull()
      if (event.type === 'plan' && before.task?.id === state.task?.id) revisions++
      if (ratio(state) < ratio(before) && before.task?.id === state.task?.id) drops++
    }
  }
  // The generator really exercises revisions and growth.
  expect(revisions).toBeGreaterThan(100)
  expect(drops).toBeGreaterThan(0)
})

test('layer 2: a step that is done cannot be set back to failed or active', () => {
  const plan = mustPlan(['# G', '## A', '- Oku', '- Çiz'])
  const done = reduce(reduce(initialState(), { type: 'plan', plan, at: 1 }), { type: 'modelStep', action: { kind: 'set', step: 'Oku', status: 'done' }, at: 2 })
  expect(progress(done.task).doneSteps).toBe(1)
  for (const status of ['failed', 'active'] as const) {
    expect(checkModelAction(done.task, { kind: 'set', step: 1, status })).toBe('error: step already done')
    expect(progress(reduce(done, { type: 'modelStep', action: { kind: 'set', step: 'Oku', status }, at: 3 }).task).doneSteps).toBe(1)
  }
  expect(checkModelAction(done.task, { kind: 'set', step: 1, status: 'done' })).toBeNull()
})
