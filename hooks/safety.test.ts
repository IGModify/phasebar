import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { COMMAND_TEXT } from './settings'
import { TOOL_FULL_NAME } from './report'
import { BAND, PLAN, approvePlan, drawnText, endTurn, finish, settle, spawn, start, world } from './fixtures'
import type { Surface, World } from './fixtures'

// Hook safety: for every hook the module registers, force the mod's own work to throw (every
// $.state.get is refused, or the seeded state is corrupt) and check three things: the hook returns
// what next(e) returned, an error record lands in the store, and a toast was shown.

/** The render hook rate-limits its error reports by clock time, so each test starts at a later time. */
let epoch = 0
const nextNow = (): number => ++epoch * 1_000_000

const SENTINEL_TEXT = { text: 'sentinel' }

type Case = {
  name: string
  /** Where the error records must say the failure happened (every entry must be present). */
  wheres: string[]
  /** The bottom answer: what `next(e)` resolves to. */
  register: (on: On) => void
  /** The call; `index` 0 runs with the mod healthy, 1 with its work broken. */
  call: ($: Engine, index: number) => Promise<unknown>
  /** What the broken call must still return. */
  expected: object
  /** The healthy call returns the same value (a pure pass-through hook). */
  passthrough: boolean
  options?: { reporting: boolean }
}

const COMPOSE = { model: 'm', promptModel: 'm', surfaces: [], tools: [], outputStyle: null, traits: [] } as const
const sentinelElement = { type: 'Text', props: {}, children: ['sentinel'] }

function renderCase(surface: Surface): Case {
  return {
    name: `ui.render AbovePrompt on ${surface}`,
    wheres: ['render'],
    register: on => {
      on('ui.render', () => sentinelElement as never)
    },
    call: $ => $.ui.render({ plugin: 'phasebar', surface, component: 'AbovePrompt', props: BAND } as never),
    expected: sentinelElement,
    passthrough: true,
  }
}

function commandCase(command: string, where: string): Case {
  return {
    name: `command.run /${command}`,
    wheres: [where],
    register: on => {
      on('command.run', () => SENTINEL_TEXT)
    },
    call: $ => $.command.run({ command } as never),
    expected: SENTINEL_TEXT,
    passthrough: false,
  }
}

const toolCall = (tool: string, extra: Record<string, unknown> = {}) => ($: Engine): Promise<unknown> =>
  $.tool.call({ tool, ...extra } as never)

const CASES: Case[] = [
  {
    name: 'session.start',
    wheres: ['session.start', 'reporting', 'reporting tool'],
    register: on => {
      on('session.start', () => ({ cwd: '/sentinel' }))
    },
    call: $ => start($),
    expected: { cwd: '/sentinel' },
    passthrough: true,
  },
  {
    name: 'tool.call (an ordinary tool)',
    wheres: ['tool.call'],
    register: on => {
      on('tool.call', () => ({ result: 'sentinel' }))
    },
    call: toolCall('Read', { file_path: '/a/b/auth.ts' }),
    expected: { result: 'sentinel' },
    passthrough: true,
  },
  {
    name: 'tool.call AskUserQuestion',
    wheres: ['tool.call'],
    register: on => {
      on('tool.call', () => ({ result: 'sentinel' }))
    },
    call: toolCall('AskUserQuestion'),
    expected: { result: 'sentinel' },
    passthrough: true,
  },
  {
    name: 'tool.call ExitPlanMode (approval result untouched)',
    wheres: ['tool.call', 'plan'],
    register: on => {
      on('tool.call', () => ({ result: { plan: PLAN, isAgent: false, planWasEdited: true }, text: 'engine answer' }))
    },
    call: toolCall('ExitPlanMode'),
    expected: { result: { plan: PLAN, isAgent: false, planWasEdited: true }, text: 'engine answer' },
    passthrough: true,
  },
  {
    name: 'agent.spawn',
    wheres: ['agent.spawn'],
    register: on => {
      on('agent.spawn', () => ({ agentId: 'a1', model: 'm' }))
    },
    call: $ => spawn($, 'Rota oluştur'),
    expected: { agentId: 'a1', model: 'm' },
    passthrough: true,
  },
  {
    name: 'agent.report',
    wheres: ['agent.report'],
    register: on => {
      on('agent.report', () => SENTINEL_TEXT)
    },
    call: $ => finish($, 'x'),
    expected: SENTINEL_TEXT,
    passthrough: true,
  },
  {
    name: 'turn.start',
    wheres: ['turn.start'],
    register: on => {
      on('turn.start', () => ({ turnId: 'sentinel' }))
    },
    call: $ => $.turn.start({ turnId: 't1' } as never),
    expected: { turnId: 'sentinel' },
    passthrough: true,
  },
  {
    name: 'turn.complete',
    wheres: ['turn.complete'],
    register: on => {
      on('turn.complete', () => SENTINEL_TEXT)
    },
    call: $ => endTurn($),
    expected: SENTINEL_TEXT,
    passthrough: true,
  },
  {
    name: 'session.state',
    wheres: ['session.state'],
    register: on => {
      on('session.state', () => ({ status: 'busy' }) as never)
    },
    // The hook acts on a change only: waiting first, then back to busy.
    call: ($, index) => ($.session.state as (e: unknown) => Promise<unknown>)(index === 0 ? { status: 'waiting', waitingFor: 'permission prompt' } : { status: 'busy' }),
    expected: { status: 'busy' },
    passthrough: false,
  },
  renderCase('desktop'),
  renderCase('terminal'),
  renderCase('vscode'),
  renderCase('mobile'),
  {
    ...commandCase('phasebar', '/phasebar'),
    // The mod keeps its core state in memory, so /phasebar only reads a stored atom (isHidden) once there is a bar to toggle.
    register: on => {
      on('command.run', () => SENTINEL_TEXT)
      on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: PLAN, isAgent: false } }))
    },
    call: async ($, index) => {
      if (index === 0) {
        await approvePlan($)
        await settle()
      }

      return $.command.run({ command: 'phasebar' } as never)
    },
  },
  commandCase('phasebar-clear', '/phasebar-clear'),
  commandCase('phasebar-report', '/phasebar-report'),
  {
    name: 'prompt.compose',
    wheres: ['prompt.compose'],
    register: on => {
      on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'intro', scope: 'shared' as const }] }))
    },
    call: $ => $.prompt.compose(COMPOSE as never),
    expected: { sections: [{ id: 'intro', text: 'intro', scope: 'shared' }] },
    passthrough: true,
  },
  {
    name: 'tool.offer',
    wheres: ['tool.offer'],
    register: on => {
      on('tool.offer', () => ({ isOffered: true }))
    },
    call: $ => $.tool.offer({ tool: TOOL_FULL_NAME, provider: { plugin: 'phasebar', tier: 'user' }, for: 'list' } as never),
    expected: { isOffered: true },
    // Healthy and reporting off, the mod refuses the tool; broken, it leaves the engine's answer alone.
    passthrough: false,
  },
]

function reported(w: World, where: string): boolean {
  return w.errors().some(record => record.where === where && record.message.includes('state is gone'))
}

for (const item of CASES) {
  test(`hook safety: ${item.name} returns next(e) unchanged and records the error`, async ($, on) => {
    const w = world(on, { now: nextNow() })
    item.register(on)

    const healthy = await item.call($, 0)
    await settle()
    expect(w.errors()).toEqual([])

    w.broken.state = true
    await w.clock.advance(61_000)
    const broken = await item.call($, 1)
    await settle()

    expect(broken).toMatchObject(item.expected)
    if (item.passthrough) expect(broken).toEqual(healthy)
    for (const where of item.wheres) expect(reported(w, where)).toBe(true)
    expect(w.toasts.some(text => text.startsWith('phasebar: '))).toBe(true)
  })
}

test('hook safety: the layer-2 tool answers the model with one error line and records the failure', { options: { reporting: true } }, async ($, on) => {
  const w = world(on, { now: nextNow() })
  on('tool.call', () => ({ result: 'unused bottom' }))
  w.broken.state = true

  const out = await $.tool.call({ tool: TOOL_FULL_NAME, next: true } as never)

  expect(out.result).toBe('error: phasebar failed')
  expect(reported(w, 'progress tool')).toBe(true)
  expect(w.toasts.some(text => text.startsWith('phasebar: progress tool'))).toBe(true)
})

test('hook safety: render errors are reported once a minute, not on every redraw', async ($, on) => {
  const w = world(on, { now: nextNow() })
  on('ui.render', () => sentinelElement as never)
  w.broken.state = true
  const render = (): Promise<unknown> => $.ui.render({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: BAND } as never)

  await render()
  await render()
  await render()
  expect(w.errors().filter(record => record.where === 'render')).toHaveLength(1)
  await w.clock.advance(61_000)
  await render()
  expect(w.errors().filter(record => record.where === 'render')).toHaveLength(2)
})

test('hook safety: when the store refuses the record, the status line says so and the hook still returns', async ($, on) => {
  const w = world(on, { now: nextNow(), denyErrorWrites: true })
  on('turn.complete', () => SENTINEL_TEXT)
  w.broken.state = true

  const ran = await endTurn($)

  expect(ran).toMatchObject(SENTINEL_TEXT)
  expect(w.errors()).toEqual([])
  expect(w.toasts.some(text => text.startsWith('phasebar: turn.complete'))).toBe(true)
  expect(w.statuses.some(text => text.includes('not saved'))).toBe(true)
})

test('hook safety: corrupt seeded state makes session.start fail softly: result unchanged, error recorded', async ($, on) => {
  const seed = { 'session:s1': { task: { id: 'x', title: 'x', status: 'running', startedAt: 0, phases: [null] }, agents: [], lastEventAt: 1, activity: null } }
  const w = world(on, { now: nextNow(), seed })
  on('session.start', () => ({ cwd: '/sentinel' }))

  const ran = await start($)

  expect(ran).toMatchObject({ cwd: '/sentinel' })
  expect(w.errors().some(record => record.where === 'session.start')).toBe(true)
  expect(w.toasts.some(text => text.startsWith('phasebar: session.start'))).toBe(true)
})

test('hook safety: a failed event does not stall the chain; the next healthy plan still builds the bar', async ($, on) => {
  const w = world(on, { now: nextNow() })
  on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: PLAN, isAgent: false } }))
  on('agent.spawn', (_$, e) => ({ agentId: `id-${e.description}`, model: 'm' }))

  w.broken.state = true
  await approvePlan($)
  await spawn($, 'Rota oluştur')
  expect(await drawnText($, 'terminal')).not.toContain('Login ekle')
  await settle()
  const failures = w.errors().length
  expect(failures).toBeGreaterThan(0)

  w.broken.state = false
  await approvePlan($)
  await settle()
  expect(w.errors()).toHaveLength(failures)
  expect(await drawnText($, 'terminal')).toContain('Login ekle')
})

test('hook safety: ExitPlanMode that was refused passes through and builds no bar', async ($, on) => {
  const w = world(on, { now: nextNow() })
  on('tool.call', { tool: 'ExitPlanMode' }, () => ({ deny: 'not approved' }))

  const ran = await approvePlan($)

  expect(JSON.stringify(ran)).toContain('not approved')
  await settle()
  expect(w.errors()).toEqual([])
  expect(await drawnText($, 'terminal')).not.toContain('Login ekle')
})

test('hook safety: the command texts stay the mod\'s own when healthy', async ($, on) => {
  world(on, { now: nextNow() })
  on('command.run', () => SENTINEL_TEXT)

  expect((await $.command.run({ command: 'phasebar' } as never)).text).toBe(COMMAND_TEXT.nothing)
  expect((await $.command.run({ command: 'phasebar-clear' } as never)).text).toBe(COMMAND_TEXT.cleared)
})
