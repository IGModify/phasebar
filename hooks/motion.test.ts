import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { Step, StepStatus, Task, TaskStatus } from '../types'
import { barSvg, statusDotSvg } from './barSvg'
import type { BarOptions } from './barSvg'
import { reduce, initialState } from './engine'
import type { CoreEvent } from './engine'
import { parsePlan } from './plan'
import { sweepCell, terminalBar } from './terminalBar'

// States and motion: the spring, the done motion, the shimmer switches, the stall threshold, the
// terminal frame timer, the one-time collapse and doneSeconds.

const OPTS: BarOptions = { width: 300, theme: 'auto', shimmer: true, now: 100_000 }

function step(id: string, status: StepStatus, extra: Partial<Step> = {}): Step {
  return { id, title: id, status, ...extra }
}

function task(status: TaskStatus, phases: Step[][], extra: Partial<Task> = {}): Task {
  return { id: 't1', title: 'Login ekle', status, startedAt: 0, phases: phases.map((steps, i) => ({ title: `Aşama ${i + 1}`, steps })), ...extra }
}

const hasShimmer = (svg: string): boolean => svg.includes('class="sh"')

test('spring: a segment whose step ended under 400 ms ago animates from the fill without it, later renders are still', () => {
  const t = task('running', [[step('a', 'done', { endedAt: 99_900 }), step('b', 'active')], [step('c', 'pending')]])
  const svg = barSvg(t, OPTS)
  expect(svg).toContain('class="f sp s0"')
  expect(svg).toContain('cubic-bezier(.34,1.56,.64,1)')
  expect(svg).toContain('-100ms') // carries on 100 ms in, no replay
  expect(svg).toContain('@keyframes pbs0{from{width:0px}to{width:')
  expect(svg).toContain('clip-path="url(#pbk0)"')
  // The other segment has nothing new.
  expect(svg).not.toContain('pbs1')
  // 400 ms later and after: drawn static.
  for (const now of [100_300, 100_400, 160_000]) {
    const late = barSvg(t, { ...OPTS, now })
    expect(late).not.toContain('sp s0')
    expect(late).not.toContain('@keyframes pbs0')
  }
})

test('spring: starts from the earlier fill, and a fill that goes back (revision adds steps) is not animated', () => {
  const two = task('running', [[step('a', 'done', { endedAt: 50_000 }), step('b', 'done', { endedAt: 99_950 }), step('c', 'active'), step('d', 'pending')]])
  const svg = barSvg(two, OPTS)
  // 2 of 4 done, 1 of them just now: from 1/4 of 300 = 75 to 150.
  expect(svg).toContain('from{width:75px}to{width:150px}')
  // Same done steps, more steps added by a revision: nothing ended just now, so the fill snaps back.
  const revised = task('running', [[step('a', 'done', { endedAt: 50_000 }), step('b', 'done', { endedAt: 60_000 }), step('c', 'active'), step('d', 'pending'), step('e', 'pending', { addedInRevision: 99_990 })]])
  expect(barSvg(revised, OPTS)).not.toContain(' sp ')
})

test('spring: reduced motion switches it off in the CSS, the static width is the end state', () => {
  const t = task('running', [[step('a', 'done', { endedAt: 99_900 }), step('b', 'active')]])
  const svg = barSvg(t, OPTS)
  expect(svg).toContain('.pb .sp{animation:none}')
  expect(svg).toContain('@media (prefers-reduced-motion:reduce)')
  expect(svg).toMatch(/class="f sp s0" x="0" y="0" width="150"/)
})

test('done: green fade on the fill and the check draw run only in the first second after endedAt', () => {
  const done = task('done', [[step('a', 'done', { endedAt: 99_900 }), step('b', 'done', { endedAt: 99_900 })]], { endedAt: 99_900 })
  const inside = barSvg(done, OPTS)
  expect(inside).toContain('class="f fg go')
  expect(statusDotSvg(done, { theme: 'auto', now: 100_000 })).toContain('class="ck dr"')
  // After the window both are static.
  const outside = barSvg(done, { ...OPTS, now: 101_000 })
  expect(outside).not.toContain('fg go')
  expect(statusDotSvg(done, { theme: 'auto', now: 101_000 })).not.toContain('class="ck dr"')
  expect(statusDotSvg(done, { theme: 'auto' })).not.toContain('class="ck dr"')
  // Not done: no check and no green motion at all.
  expect(barSvg(task('running', [[step('a', 'done', { endedAt: 99_900 }), step('b', 'active')]]), OPTS)).not.toContain('go"')
})

test('done: the check starts after the fill has landed and the draw ends inside 2 s', () => {
  const done = task('done', [[step('a', 'done', { endedAt: 100_000 })]], { endedAt: 100_000 })
  expect(statusDotSvg(done, { theme: 'light', now: 100_000 })).toContain('animation-delay:400ms')
  expect(statusDotSvg(done, { theme: 'light', now: 100_300 })).toContain('animation-delay:100ms')
  expect(statusDotSvg(done, { theme: 'light', now: 100_000 })).toContain('pathLength="10"')
})

test('shimmer: only running and stalled, leftward, 1.6 s, slower when stalled, off with shimmer=false', () => {
  const phases = [[step('a', 'done'), step('b', 'active'), step('c', 'pending')]]
  const statuses: TaskStatus[] = ['running', 'stalled', 'awaitingInput', 'yourTurn', 'paused', 'error', 'done']
  for (const status of statuses) {
    const svg = barSvg(task(status, phases), OPTS)
    expect(hasShimmer(svg)).toBe(status === 'running' || status === 'stalled')
  }
  const running = barSvg(task('running', phases), OPTS)
  expect(running).toContain('animation:pbsh 1.6s linear infinite')
  expect(barSvg(task('stalled', phases), OPTS)).toContain('animation:pbsh 3.2s linear infinite')
  // Leftward: it starts at the right end of the segment and ends left of it.
  const keyframes = /@keyframes pbsh\{from\{transform:translateX\(([-\d.]+)px\)\}to\{transform:translateX\(([-\d.]+)px\)\}\}/.exec(running)
  expect(Number(keyframes?.[1]) > Number(keyframes?.[2])).toBe(true)
  // shimmer=false: no shimmer anywhere, the awaiting pulse stays.
  const off = { ...OPTS, shimmer: false }
  expect(hasShimmer(barSvg(task('running', phases), off))).toBe(false)
  expect(barSvg(task('awaitingInput', phases), off)).toContain('class="a am pu"')
  expect(barSvg(task('running', phases), off)).not.toContain('url(#pbg)')
})

test('terminal sweep: one cell, leftward, a pause between rounds, same width', () => {
  expect(sweepCell(10, 0)).toBe(9)
  expect(sweepCell(10, 1)).toBe(8)
  expect(sweepCell(10, 9)).toBe(0)
  expect(sweepCell(10, 10)).toBeNull()
  expect(sweepCell(10, 13)).toBe(9)
  const t = task('running', [[step('a', 'done'), step('b', 'active')], [step('c', 'pending'), step('d', 'pending')]])
  const widthOf = (frame?: number): number =>
    terminalBar(t, { width: 24, ...(frame === undefined ? {} : { frame }) }).reduce((sum, run) => sum + run.text.length, 0)
  for (const frame of [undefined, 0, 3, 7, 12]) expect(widthOf(frame)).toBe(24)
  const bright = (frame: number): number => terminalBar(t, { width: 24, frame }).filter(run => run.bright === true).reduce((sum, run) => sum + run.text.length, 0)
  expect(bright(0)).toBe(1)
  expect(bright(4)).toBe(1)
  expect(terminalBar(t, { width: 24 }).some(run => run.bright === true)).toBe(false)
  // Only the active capsule: frame 0 lights the right end of the first capsule (cells 0..11), never the second.
  const runs = terminalBar(t, { width: 24, frame: 0 })
  let at = 0
  let lit = -1
  for (const run of runs) {
    if (run.bright === true) lit = at
    at += run.text.length
  }
  expect(lit).toBeLessThan(12)
})

test('terminal sweep: not in any state but running and stalled', () => {
  const phases = [[step('a', 'done'), step('b', 'active'), step('c', 'pending')]]
  for (const status of ['awaitingInput', 'yourTurn', 'paused', 'error', 'done'] as TaskStatus[]) {
    expect(terminalBar(task(status, phases), { width: 20, frame: 2 }).some(run => run.bright === true)).toBe(false)
  }
  expect(terminalBar(task('stalled', phases), { width: 20, frame: 2 }).some(run => run.bright === true)).toBe(true)
})

test('stall: 30 s in the last phase, stallSeconds elsewhere', () => {
  const parsed = parsePlan(['# G', '', '## A', '- bir', '- iki', '', '## B', '- üç'].join('\n'))
  if (parsed === null) throw new Error('plan')
  const planned = reduce(initialState(), { type: 'plan', plan: parsed, at: 1000 })
  const tick = (at: number): CoreEvent => ({ type: 'tick', at, stallMs: 60_000, lastPhaseStallMs: 30_000 })
  const first = reduce(planned, { type: 'spawn', agentId: 'a', description: 'bir', subagentType: 'x', at: 1000 })
  expect(reduce(first, tick(1000 + 45_000)).task?.status).toBe('running')
  expect(reduce(first, tick(1000 + 60_000)).task?.status).toBe('stalled')
  const second = reduce(reduce(reduce(first, { type: 'report', agentId: 'a', status: 'completed', at: 2000 }), { type: 'spawn', agentId: 'b', description: 'iki', subagentType: 'x', at: 2000 }), { type: 'report', agentId: 'b', status: 'completed', at: 2000 })
  const last = reduce(second, { type: 'spawn', agentId: 'c', description: 'üç', subagentType: 'x', at: 2000 })
  expect(reduce(last, tick(2000 + 29_000)).task?.status).toBe('running')
  expect(reduce(last, tick(2000 + 30_000)).task?.status).toBe('stalled')
})

// ---- register level: timers, the one-time collapse, doneSeconds ----

const PLAN = ['# Login ekle', '', '## Backend', '- Rota oluştur', '', '## Frontend', '- Form çiz'].join('\n')
const BAND = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 6, bodyColumns: 100, scroll: { offset: 0, bodyRows: 5 }, view: {} } as const

type Probe = { clock: ReturnType<typeof mock.clock>; frames: number }

function setup(on: On): Probe {
  const probe: Probe = { clock: mock.clock(on, { now: 1000 }), frames: 0 }
  // The frame counter is written once per timer period: counting the writes counts the frames.
  on('state.set', (_$, e, next) => {
    if (JSON.stringify(e).includes('motionFrame')) probe.frames += 1

    return next(e)
  })
  on('agent.report', () => ({ text: '' }))
  on('turn.start', () => ({ turnId: 'tt' }))
  mock.store(on)
  on('session.id', () => ({ value: 'motion' }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: PLAN, isAgent: false } }))
  on('agent.spawn', (_$, e) => ({ agentId: `id-${e.description}`, model: 'm' }))

  return probe
}

async function spawn($: Engine, description: string): Promise<void> {
  await $.agent.spawn({ tool_use_id: description, prompt: 'p', description, subagentType: 'x', parentModel: 'm' } as never)
}

async function finish($: Engine, description: string): Promise<void> {
  await $.agent.report({ agentId: `id-${description}`, subagentType: 'x', provider: { plugin: 'x', tier: 'user' }, status: 'completed', text: '' } as never)
}

const frames = (probe: Probe): number => probe.frames

test('terminal frame timer: starts only on a mounted terminal row with a running task, stops on yourTurn, done, paused', async ($, on) => {
  const probe = setup(on)
  await $.tool.call({ tool: 'ExitPlanMode' })
  await spawn($, 'Rota oluştur')
  // Running, but nothing has drawn the terminal row yet: only the 5 s stall timer runs.
  await probe.clock.advance(1000)
  expect(frames(probe)).toBe(0)
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'terminal', component: 'AbovePrompt', props: BAND })
  await probe.clock.advance(1000)
  expect(frames(probe)).toBeGreaterThanOrEqual(9)
  expect(frames(probe)).toBeLessThanOrEqual(11)
  // yourTurn: stops.
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  await probe.clock.advance(100)
  const stopped = frames(probe)
  await probe.clock.advance(2000)
  expect(frames(probe)).toBe(stopped)
  // A new turn starts it again, an abort stops it, done keeps it stopped.
  await $.turn.start({ turnId: 't2' } as never)
  await probe.clock.advance(1000)
  expect(frames(probe)).toBeGreaterThan(stopped)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't2', reason: 'answer' })
  await probe.clock.advance(100)
  const paused = frames(probe)
  await probe.clock.advance(2000)
  expect(frames(probe)).toBe(paused)
  await ui.unmount()
})

test('terminal frame timer: never on the desktop, never with shimmer=false, stops when the bar is done', async ($, on) => {
  const probe = setup(on)
  await $.tool.call({ tool: 'ExitPlanMode' })
  await spawn($, 'Rota oluştur')
  const desktop = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  await probe.clock.advance(3000)
  expect(frames(probe)).toBe(0)
  await desktop.unmount()
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'terminal', component: 'AbovePrompt', props: BAND })
  await probe.clock.advance(1000)
  expect(frames(probe)).toBeGreaterThan(0)
  await finish($, 'Rota oluştur')
  await spawn($, 'Form çiz')
  await finish($, 'Form çiz')
  await probe.clock.advance(100)
  const atDone = frames(probe)
  await probe.clock.advance(3000)
  expect(frames(probe)).toBe(atDone)
  await ui.unmount()
})

test('shimmer=false: no frame timer on the terminal', { options: { shimmer: false } }, async ($, on) => {
  const probe = setup(on)
  await $.tool.call({ tool: 'ExitPlanMode' })
  await spawn($, 'Rota oluştur')
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'terminal', component: 'AbovePrompt', props: BAND })
  await probe.clock.advance(3000)
  expect(frames(probe)).toBe(0)
  await ui.unmount()
})

async function finishAll($: Engine): Promise<void> {
  await $.tool.call({ tool: 'ExitPlanMode' })
  await spawn($, 'Rota oluştur')
  await finish($, 'Rota oluştur')
  await spawn($, 'Form çiz')
  await finish($, 'Form çiz')
}

test('done: an open expanded view collapses once; reopening it is left alone', async ($, on) => {
  setup(on)
  await $.tool.call({ tool: 'ExitPlanMode' })
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  await ui.press({ key: 'collapse' })
  expect(JSON.stringify(await ui.drawn())).toContain('▾')
  await spawn($, 'Rota oluştur')
  await finish($, 'Rota oluştur')
  expect(JSON.stringify(await ui.drawn())).toContain('▾')
  await spawn($, 'Form çiz')
  await finish($, 'Form çiz')
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).toContain('▸')
  await ui.press({ key: 'collapse' })
  expect(JSON.stringify(await ui.drawn())).toContain('▾')
  // Later events (a turn end) do not collapse it again.
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).toContain('▾')
  await ui.unmount()
})

test('doneSeconds 60: one timeout on the done transition hides the bar when it fires; a new plan brings it back', async ($, on) => {
  const probe = setup(on)
  await finishAll($)
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"Svg"')
  await probe.clock.advance(59_000)
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"Svg"')
  await probe.clock.advance(2000)
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).not.toContain('"type":"Svg"')
  await $.tool.call({ tool: 'ExitPlanMode' })
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"Svg"')
  await ui.unmount()
})

test('doneSeconds: a new plan before the timeout clears it', async ($, on) => {
  const probe = setup(on)
  await finishAll($)
  await $.tool.call({ tool: 'ExitPlanMode' })
  await probe.clock.advance(120_000)
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"Svg"')
  await ui.unmount()
})

test('doneSeconds 0: no timeout, the finished bar stays until the next message', { options: { doneSeconds: 0 } }, async ($, on) => {
  const probe = setup(on)
  await finishAll($)
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  await probe.clock.advance(600_000)
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"Svg"')
  await $.turn.start({ turnId: 't9' } as never)
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).not.toContain('"type":"Svg"')
  await ui.unmount()
})
