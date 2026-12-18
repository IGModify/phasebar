import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { COMMAND_TEXT, COMMANDS, effectiveReporting, readSettings } from './settings'

const PLAN = ['# Login ekle', '', '## Backend', '- Rota oluştur', '', '## Frontend', '- Form çiz'].join('\n')
const BAND = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 6, bodyColumns: 200, scroll: { offset: 0, bodyRows: 5 }, view: {} } as const

type Probe = { clock: ReturnType<typeof mock.clock>; frames: () => number; problems: string[]; registered: { name: string; description: string }[] }

function setup(on: On): Probe {
  const problems: string[] = []
  const registered: { name: string; description: string }[] = []
  on('command.register', (_$, e) => {
    registered.push({ name: e.name, description: e.description })

    return { value: { command: e.name } } as never
  })
  let frames = 0
  on('ui.toast', (_$, e) => {
    problems.push(String(Reflect.get(e, 'message') ?? JSON.stringify(e)))

    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  const clock = mock.clock(on, { now: 1000 })
  on('state.set', (_$, e, next) => {
    if (JSON.stringify(e).includes('motionFrame')) frames += 1

    return next(e)
  })
  mock.store(on)
  on('session.id', () => ({ value: 'cmd-session' }))
  on('session.start', () => ({ cwd: '/' }))
  on('turn.start', () => ({ turnId: 'tt' }))
  on('turn.complete', () => ({ text: '' }))
  on('agent.report', () => ({ text: '' }))
  on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: PLAN, isAgent: false } }))
  on('agent.spawn', (_$, e) => ({ agentId: `id-${e.description}`, model: 'sonnet' }))

  return { clock, frames: () => frames, problems, registered }
}

async function start($: Engine): Promise<void> {
  await $.session.start({ cwd: '/', surface: null, isInteractive: true })
}

async function spawn($: Engine, description: string): Promise<void> {
  await $.agent.spawn({ tool_use_id: description, prompt: 'p', description, subagentType: 'x', parentModel: 'm' } as never)
}

async function finish($: Engine, description: string): Promise<void> {
  await $.agent.report({ agentId: `id-${description}`, subagentType: 'x', provider: { plugin: 'x', tier: 'user' }, status: 'completed', text: '' } as never)
}

async function finishAll($: Engine): Promise<void> {
  await $.tool.call({ tool: 'ExitPlanMode' })
  await spawn($, 'Rota oluştur')
  await finish($, 'Rota oluştur')
  await spawn($, 'Form çiz')
  await finish($, 'Form çiz')
}

const run = async ($: Engine, command: string): Promise<string | undefined> => (await $.command.run({ command } as never)).text

test('session.start registers the three commands with a short Turkish description', async ($, on) => {
  const probe = setup(on)
  await start($)
  expect(probe.registered).toEqual(COMMANDS.map(c => ({ name: c.name, description: c.description })))
  expect(probe.problems).toEqual([])
})

test('/phasebar with nothing to show says so and changes nothing', async ($, on) => {
  const probe = setup(on)
  await start($)
  expect(await run($, 'phasebar')).toBe(COMMAND_TEXT.nothing)
  expect(probe.problems).toEqual([])
})

test('/phasebar hides the bar and shows it again', async ($, on) => {
  setup(on)
  await start($)
  await $.tool.call({ tool: 'ExitPlanMode' })
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"Svg"')
  expect(await run($, 'phasebar')).toBe(COMMAND_TEXT.hidden)
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).not.toContain('"type":"Svg"')
  expect(await run($, 'phasebar')).toBe(COMMAND_TEXT.shown)
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"Svg"')
  await ui.unmount()
})

test('/phasebar-clear removes the bar and the agents and cancels the done timeout', async ($, on) => {
  const probe = setup(on)
  await start($)
  await finishAll($)
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"Svg"')
  expect(await run($, 'phasebar-clear')).toBe(COMMAND_TEXT.cleared)
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).not.toContain('"type":"Svg"')
  // The old done timeout would hide the next plan's bar at 60 s: it must be gone.
  await probe.clock.advance(30_000)
  await $.tool.call({ tool: 'ExitPlanMode' })
  await probe.clock.advance(40_000)
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"Svg"')
  await ui.unmount()
  expect(probe.problems).toEqual([])
})

test('/phasebar-clear stops the terminal frame timer and the stall timer', async ($, on) => {
  const probe = setup(on)
  await start($)
  await $.tool.call({ tool: 'ExitPlanMode' })
  await spawn($, 'Rota oluştur')
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'terminal', component: 'AbovePrompt', props: BAND })
  await probe.clock.advance(1000)
  expect(probe.frames()).toBeGreaterThan(0)
  await run($, 'phasebar-clear')
  await probe.clock.advance(100)
  const stopped = probe.frames()
  await probe.clock.advance(3000)
  expect(probe.frames()).toBe(stopped)
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).not.toContain('Rota')
  await ui.unmount()
})

for (const reporting of [false, true]) {
  test(`/phasebar-report flips the effective value both ways from setting ${reporting}`, { options: { reporting } }, async ($, on) => {
    setup(on)
    await start($)
    const first = reporting ? COMMAND_TEXT.reportOff : COMMAND_TEXT.reportOn
    const second = reporting ? COMMAND_TEXT.reportOn : COMMAND_TEXT.reportOff
    expect(await run($, 'phasebar-report')).toBe(first)
    expect(await run($, 'phasebar-report')).toBe(second)
    expect(await run($, 'phasebar-report')).toBe(first)
  })
}

test('/phasebar-report is remembered for the session across a restart of the module state', async ($, on) => {
  setup(on)
  await start($)
  expect(await run($, 'phasebar-report')).toBe(COMMAND_TEXT.reportOn)
  // A second session.start (hot reload or resume) reads it back instead of resetting it.
  await start($)
  expect(await run($, 'phasebar-report')).toBe(COMMAND_TEXT.reportOff)
})

for (const surface of ['desktop', 'terminal'] as const) {
  for (const showAgents of [true, false]) {
    test(`${surface}: showAgents=${showAgents} ${showAgents ? 'shows' : 'removes'} the agent suffix and rows`, { options: { showAgents } }, async ($, on) => {
      setup(on)
      await $.tool.call({ tool: 'ExitPlanMode' })
      await spawn($, 'Rota oluştur')
      await spawn($, 'Yardımcı araştırma')
      const ui = await $.ui.mount({ plugin: 'phasebar', surface, component: 'AbovePrompt', props: BAND })
      const mounted = ui as unknown as {
        find: (q: { text?: string | RegExp }) => Promise<unknown>
        press: (t: { key: string }) => Promise<unknown>
      }
      expect((await mounted.find({ text: /2 ajan/ })) !== undefined).toBe(showAgents)
      await mounted.press({ key: 'collapse' })
      expect((await mounted.find({ text: /Yardımcı araştırma/ })) !== undefined).toBe(showAgents)
      expect((await mounted.find({ text: /Rota oluştur/ })) !== undefined).toBe(true)
      expect(JSON.stringify(await ui.drawn())).not.toContain(showAgents ? 'NEVER' : 'sonnet')
      await ui.unmount()
    })
  }
}

test('settings: whole numbers, clamped; bad values fall back to the defaults', () => {
  const low = readSettings({ doneSeconds: -5, stallSeconds: 2 })
  expect(low.doneMs).toBe(0)
  expect(low.stallMs).toBe(10_000)
  expect(low.lastPhaseStallMs).toBe(10_000)
  const mid = readSettings({ doneSeconds: 12.6, stallSeconds: 45.4 })
  expect(mid.doneMs).toBe(13_000)
  expect(mid.stallMs).toBe(45_000)
  expect(mid.lastPhaseStallMs).toBe(30_000)
  const high = readSettings({ doneSeconds: 1e9, stallSeconds: 1e9 })
  expect(high.doneMs).toBe(86_400_000)
  expect(high.stallMs).toBe(86_400_000)
  const bad = readSettings({ doneSeconds: 'x', stallSeconds: Number.NaN, shimmer: 'no', reporting: 1 })
  expect(bad.doneMs).toBe(60_000)
  expect(bad.stallMs).toBe(60_000)
  expect(bad.shimmer).toBe(true)
  expect(bad.reporting).toBe(false)
  const defaults = readSettings({})
  expect([defaults.reporting, defaults.shimmer, defaults.showAgents]).toEqual([false, true, true])
  expect(readSettings({ showAgents: false, shimmer: false, reporting: true })).toMatchObject({ showAgents: false, shimmer: false, reporting: true })
})

test('settings: the session override wins over the setting', () => {
  expect(effectiveReporting(false, null)).toBe(false)
  expect(effectiveReporting(true, null)).toBe(true)
  expect(effectiveReporting(true, false)).toBe(false)
  expect(effectiveReporting(false, true)).toBe(true)
})
