import { expect, test } from 'claude-code/testing'

import type { AgentRow, Attempt, Phase, Step, Task } from '../types'
import { ADDED_MARK_MS, FINISHED_AGENT_CAP, REMOVED_TEXT, agentRows, phaseSummaries, unionMs } from './expandedData'
import { terminalExpandedView, expandedView } from './expanded'
import { compactRow } from './row'
import { terminalRow } from './terminalRow'

const NOW = 1_000_000

const span = (from: number, to: number | undefined, status: Attempt['status'] = 'completed'): Attempt => ({
  agentId: `a${from}`,
  startedAt: from,
  ...(to === undefined ? {} : { endedAt: to }),
  status,
})
const step = (id: string, status: Step['status'], extra: Partial<Step> = {}): Step => ({ id, title: `Adım ${id}`, status, ...extra })
const done = (id: string, from: number, to: number, extra: Partial<Step> = {}): Step =>
  step(id, 'done', { attempts: 1, attemptLog: [span(from, to)], ...extra })
const task = (phases: Phase[], extra: Partial<Task> = {}): Task => ({ id: 't', title: 'Görev', status: 'running', startedAt: 0, phases, ...extra })
const agent = (id: string, status: AgentRow['status'], extra: Partial<AgentRow> = {}): AgentRow => ({
  agentId: id,
  description: `Ajan ${id}`,
  subagentType: 'general',
  startedAt: 0,
  status,
  ...extra,
})

test('phase duration is the union of its steps, parallel steps are not counted twice', () => {
  const t = task([
    {
      title: 'A',
      steps: [done('s1', 0, 60_000), done('s2', 30_000, 90_000), done('s3', 200_000, 230_000)],
    },
  ])
  const [phase] = phaseSummaries(t, NOW)
  // 0..90 s joined + 200..230 s = 120 s, not 150 s.
  expect(phase?.meta).toBe('3 adım · 2 dk 0 sn')
  expect(unionMs([{ from: 0, to: 10 }, { from: 5, to: 20 }, { from: 30, to: 31 }])).toBe(21)
})

test('a running attempt counts up to now; a phase that never ran shows only the step count', () => {
  const t = task([
    { title: 'A', steps: [step('s1', 'active', { attemptLog: [span(NOW - 20_000, undefined, 'running')] })] },
    { title: 'B', steps: [step('s2', 'pending'), step('s3', 'pending')] },
  ])
  const [a, b] = phaseSummaries(t, NOW)
  expect(a?.meta).toBe('1 adım · 20 sn')
  expect(b?.meta).toBe('2 adım')
})

test('only the active phase lists its steps; the others are one-line summaries', () => {
  const t = task([
    { title: 'A', steps: [done('s1', 0, 1000), done('s2', 1000, 2000)] },
    { title: 'B', steps: [done('s3', 2000, 3000), step('s4', 'active', { attemptLog: [span(NOW - 5000, undefined, 'running')] })] },
    { title: 'C', steps: [step('s5', 'pending')] },
  ])
  const phases = phaseSummaries(t, NOW)
  expect(phases.map(p => p.open)).toEqual([false, true, false])
  expect(phases.map(p => p.steps.length)).toEqual([0, 2, 0])
  expect(phases.map(p => p.mark)).toEqual(['done', 'active', 'pending'])
  expect(phases[1]?.steps.map(s => s.mark)).toEqual(['done', 'active'])
})

test('with no active step the phase of the next open step is the open one; a finished task opens none', () => {
  const waiting = task(
    [
      { title: 'A', steps: [done('s1', 0, 1000)] },
      { title: 'B', steps: [step('s2', 'pending'), step('s3', 'pending')] },
    ],
    { status: 'yourTurn' },
  )
  expect(phaseSummaries(waiting, NOW).map(p => p.open)).toEqual([false, true])
  const finished = task([{ title: 'A', steps: [done('s1', 0, 1000)] }], { status: 'done' })
  expect(phaseSummaries(finished, NOW).map(p => p.open)).toEqual([false])
  expect(phaseSummaries(finished, NOW)[0]?.mark).toBe('done')
})

test('retry count, error mark and removed-in-revision step', () => {
  const t = task([
    {
      title: 'A',
      steps: [
        done('s1', 0, 1000, { removedInRevision: true }),
        step('s2', 'error', { attempts: 2, attemptLog: [span(0, 30_000, 'failed'), span(40_000, 50_000, 'failed')] }),
        step('s3', 'pending'),
      ],
    },
  ])
  const [phase] = phaseSummaries(t, NOW)
  const [removed, retried, pending] = phase?.steps ?? []
  expect(phase?.mark).toBe('error')
  expect(removed).toMatchObject({ faded: true, removed: REMOVED_TEXT, retry: '', mark: 'done' })
  expect(retried).toMatchObject({ retry: '↻2', mark: 'error', duration: '40 sn', removed: '', faded: false })
  expect(pending).toMatchObject({ retry: '', duration: '', mark: 'pending' })
})

test('the + marker: new step of a revision, until it starts or 60 s pass', () => {
  const t = task([
    {
      title: 'A',
      steps: [
        step('s1', 'active', { startedAt: NOW - 1000, attemptLog: [span(NOW - 1000, undefined, 'running')], addedInRevision: NOW - 2000 }),
        step('s2', 'pending', { addedInRevision: NOW - 2000 }),
        step('s3', 'pending', { addedInRevision: NOW - ADDED_MARK_MS - 1 }),
        step('s4', 'pending'),
      ],
    },
  ])
  const [phase] = phaseSummaries(t, NOW)
  expect(phase?.steps.map(s => s.added)).toEqual([false, true, false, false])
})

test('a step row carries its running agents: model and tool, or "2 ajan" and the newest tool', () => {
  const t = task([{ title: 'A', steps: [step('s1', 'active'), step('s2', 'active'), step('s3', 'pending')] }])
  const agents = [
    agent('a1', 'running', { stepId: 's1', startedAt: 10, model: 'sonnet', currentTool: 'Edit a.ts' }),
    agent('a2', 'running', { stepId: 's2', startedAt: 10, model: 'sonnet', currentTool: 'Read b.ts' }),
    agent('a3', 'running', { stepId: 's2', startedAt: 20, model: 'haiku', currentTool: 'Grep x' }),
    agent('a4', 'completed', { stepId: 's3', startedAt: 0, endedAt: 5, model: 'sonnet' }),
  ]
  const [phase] = phaseSummaries(t, NOW, agents)
  expect(phase?.steps.map(s => s.agent)).toEqual(['sonnet · Edit a.ts', '2 ajan · Grep x', ''])
  expect(phaseSummaries(t, NOW)[0]?.steps.map(s => s.agent)).toEqual(['', '', ''])
})

test('the agent list leaves out agents bound to a listed step; helpers and other-phase agents stay', () => {
  const listed = new Set(['s1'])
  const rows = agentRows(
    [
      agent('on', 'running', { stepId: 's1' }),
      agent('doneOn', 'completed', { stepId: 's1', endedAt: 5 }),
      agent('other', 'completed', { stepId: 's9', endedAt: 6 }),
      agent('helper', 'running'),
    ],
    NOW,
    listed,
  )
  expect(rows.rows.map(r => r.id)).toEqual(['helper', 'other'])
  expect(agentRows([agent('on', 'running', { stepId: 's1' })], NOW, listed)).toEqual({ rows: [], more: '' })
})

test('agent rows: running first in start order, finished newest first, capped', () => {
  const finished = Array.from({ length: 7 }, (_, i) => agent(`f${i}`, 'completed', { startedAt: i * 10, endedAt: i * 10 + 5 }))
  const rows = agentRows(
    [agent('r2', 'running', { startedAt: 200 }), ...finished, agent('r1', 'running', { startedAt: 100, currentTool: 'Edit a.ts', model: 'sonnet' })],
    NOW,
  )
  expect(rows.rows.map(r => r.id)).toEqual(['r1', 'r2', 'f6', 'f5', 'f4', 'f3', 'f2'])
  expect(rows.rows.length).toBe(2 + FINISHED_AGENT_CAP)
  expect(rows.more).toBe('+2 önceki ajan')
  expect(rows.rows[0]).toMatchObject({ tool: 'Edit a.ts', model: 'sonnet', info: 'sonnet · Edit a.ts', finished: false, mark: 'active' })
  expect(rows.rows[2]).toMatchObject({ finished: true, mark: 'done', tool: '' })
  expect(agentRows([], NOW)).toEqual({ rows: [], more: '' })
})

test('finished agents never show a tool; failed and stopped get their own marks; helpers look the same', () => {
  const rows = agentRows(
    [
      agent('a', 'failed', { endedAt: 50, currentTool: 'Bash npm' }),
      agent('b', 'stopped', { endedAt: 60 }),
      agent('c', 'running', { stepId: 's1', startedAt: NOW - 3000 }),
      agent('d', 'running', { startedAt: NOW - 4000 }),
    ],
    NOW,
  )
  expect(rows.rows.map(r => r.mark)).toEqual(['active', 'active', 'stopped', 'error'])
  expect(rows.rows.every(r => r.finished || r.tool === '')).toBe(true)
  expect(rows.rows.find(r => r.id === 'a')?.tool).toBe('')
  expect(rows.rows[0]?.duration).toBe('4 sn')
})

// ---- the drawing: a fake element table that keeps tag, props and children ----

type Node = { type: string; props: Record<string, unknown>; children: Array<Node | string> }

function flatten(list: unknown): Array<Node | string> {
  if (Array.isArray(list)) return list.flatMap(flatten)
  if (list === null || list === undefined || list === false) return []
  if (typeof list === 'string') return [list]
  if (typeof list === 'number') return [String(list)]

  return [list as Node]
}

const maker =
  (type: string) =>
  (input: Record<string, unknown>): Node => {
    const { children, ...props } = input
    return { type, props, children: flatten(children) }
  }
const table = { Box: maker('Box'), Text: maker('Text'), Svg: maker('Svg'), Button: maker('Button') }

function walk(node: Node | string, visit: (n: Node, parent: Node | null) => void, parent: Node | null = null): void {
  if (typeof node === 'string') return
  visit(node, parent)
  node.children.forEach(child => walk(child, visit, node))
}

function textOf(node: Node | string): string {
  return typeof node === 'string' ? node : node.children.map(textOf).join('')
}

// The real `h` of the engine is a global; the fake table needs a factory that calls the tags.
const globals = globalThis as unknown as { h?: unknown }
const canDraw = typeof globals.h === 'function'

function sample(): { t: Task; agents: AgentRow[] } {
  const t = task(
    [
      { title: 'Backend', steps: [done('s1', 0, 1000)] },
      {
        title: 'Frontend',
        steps: [
          done('s2', 1000, 2000, { removedInRevision: true }),
          step('s3', 'error', { attempts: 2, attemptLog: [span(NOW - 90_000, NOW - 60_000, 'failed')] }),
          step('s4', 'pending'),
        ],
      },
    ],
    {},
  )
  const added = t.phases[1]?.steps[2]
  if (added !== undefined) added.addedInRevision = NOW - 100
  const agents = [
    agent('r1', 'running', { stepId: 's3', startedAt: NOW - 5000, currentTool: 'Edit a.ts', model: 'sonnet' }),
    agent('h1', 'running', { startedAt: NOW - 3000, currentTool: 'Grep z', model: 'haiku' }),
    agent('f1', 'completed', { startedAt: 0, endedAt: 4000 }),
  ]

  return { t, agents }
}

test('desktop view: ↻N, + marker, removed text and the agent on its step row; fixed texts never shrink', () => {
  if (!canDraw) return
  const { t, agents } = sample()
  const tree = expandedView(table as never, t, agents, { now: NOW, theme: 'auto' }) as unknown as Node
  const text = textOf(tree)
  expect(text).toContain('↻2')
  expect(text).toContain(REMOVED_TEXT)
  expect(text).toContain('3 adım · 31 sn')
  expect(text).toContain('sonnet · Edit a.ts')
  // The step agent is not listed a second time; the helper is.
  expect(text).not.toContain('Ajan r1')
  expect(text).toContain('Ajan h1')
  const alts: unknown[] = []
  walk(tree, n => {
    if (n.type === 'Svg') alts.push(n.props['alt'])
  })
  expect(alts.filter(alt => alt === 'revizyonda eklendi').length).toBe(1)
  const fixedTexts = ['↻2', `· ${REMOVED_TEXT}`, 'sonnet · Edit a.ts', '5 sn', 'haiku · Grep z']
  walk(tree, (n, parent) => {
    if (n.type !== 'Text' || parent === null || !fixedTexts.includes(textOf(n))) return
    expect(parent.props['flexShrink']).toBe(0)
    expect(n.props['wrap']).not.toBe('truncate-end')
  })
  // Only titles may be cut, and no Box has a numeric width.
  walk(tree, n => {
    if (n.type === 'Box') {
      expect(n.props['width']).toBeUndefined()
      expect(n.props['height']).toBeUndefined()
    }
    if (n.type === 'Text' && n.props['wrap'] === 'truncate-end') expect(['Backend', 'Frontend', 'Adım s3', 'Adım s4', 'Ajan h1', 'Ajan f1', 'Adım s2']).toContain(textOf(n))
  })
})

test('terminal view: same texts, fixed ones in non-shrinking boxes, marks from theme keys, "+" in the accent', () => {
  if (!canDraw) return
  const { t, agents } = sample()
  const tree = terminalExpandedView(table as never, t, agents, { now: NOW }) as unknown as Node
  const text = textOf(tree)
  for (const part of ['↻2', REMOVED_TEXT, 'sonnet · Edit a.ts', 'Backend', 'Frontend', 'Ajan h1']) expect(text).toContain(part)
  expect(text).not.toContain('Ajan r1')
  const colors = new Set<string>()
  let plus = 0
  walk(tree, (n, parent) => {
    if (n.type !== 'Text') return
    if (typeof n.props['color'] === 'string') colors.add(n.props['color'])
    if (textOf(n) === '+' && n.props['color'] === 'permission') plus += 1
    if (['↻2', `· ${REMOVED_TEXT}`, 'sonnet · Edit a.ts'].includes(textOf(n))) expect(parent?.props['flexShrink']).toBe(0)
  })
  expect(plus).toBe(1)
  expect([...colors].sort()).toEqual(['error', 'inactive', 'permission', 'success'])
})

test('no blank separator line when the agent list is empty', () => {
  if (!canDraw) return
  const t = task([{ title: 'A', steps: [step('s1', 'active')] }])
  const withAgent = [agent('r', 'running', { stepId: 's1' })]
  const lines = (tree: Node): number => tree.children.length
  const empty = terminalExpandedView(table as never, t, withAgent, { now: NOW }) as unknown as Node
  const helper = terminalExpandedView(table as never, t, [agent('h', 'running')], { now: NOW }) as unknown as Node
  expect(lines(helper)).toBe(lines(empty) + 2)
})

test('compact row: the agents suffix is left out while the expanded view is open', () => {
  if (!canDraw) return
  const t = task([{ title: 'A', steps: [step('s1', 'active', { startedAt: 1 })] }])
  const agents = [agent('r1', 'running', { stepId: 's1', currentTool: 'Edit a.ts' }), agent('r2', 'running')]
  const common = { now: NOW, collapsed: true, activity: null }
  const desktop = (expanded: boolean): string =>
    textOf(compactRow(table as never, t, agents, { ...common, rowWidth: 1400, shimmer: false, theme: 'auto', expanded }) as unknown as Node)
  const term = (expanded: boolean): string => textOf(terminalRow(table as never, t, agents, { ...common, columns: 200, expanded }) as unknown as Node)
  expect(desktop(false)).toContain('2 ajan (Edit a.ts)')
  expect(desktop(true)).not.toContain('ajan')
  expect(term(false)).toContain('2 ajan (Edit a.ts)')
  expect(term(true)).not.toContain('ajan')
})
