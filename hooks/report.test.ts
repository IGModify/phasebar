import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { COMMAND_TEXT } from './settings'
import { RULE_TEXT, SECTION_ID, TOOL_DESCRIPTION, TOOL_FULL_NAME, parseReport } from './report'

const PLAN = ['# Login ekle', '', '## Backend', '- Rota oluştur', '- Şema yaz', '', '## Frontend', '- Form çiz'].join('\n')
const BAND = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 6, bodyColumns: 200, scroll: { offset: 0, bodyRows: 5 }, view: {} } as const

type Probe = { problems: string[]; registered: string[] }

function setup(on: On): Probe {
  const problems: string[] = []
  const registered: string[] = []
  on('ui.toast', (_$, e) => {
    problems.push(String(Reflect.get(e, 'message') ?? JSON.stringify(e)))

    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  mock.clock(on, { now: 1000 })
  mock.store(on)
  on('tool.register', (_$, e) => {
    registered.push(e.name)

    return { value: { tool: TOOL_FULL_NAME } }
  })
  on('tool.offer', () => ({ isOffered: true }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'intro', scope: 'shared' as const }] }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }) as never)
  on('session.id', () => ({ value: 'rep-session' }))
  on('session.start', () => ({ cwd: '/' }))
  on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: PLAN, isAgent: false } }))
  on('agent.spawn', (_$, e) => ({ agentId: `id-${e.description}`, model: 'sonnet' }))
  on('agent.report', () => ({ text: '' }))

  return { problems, registered }
}

const start = ($: Engine): Promise<unknown> => $.session.start({ cwd: '/', surface: null, isInteractive: true })
const run = async ($: Engine, command: string): Promise<string | undefined> => (await $.command.run({ command } as never)).text
const call = async ($: Engine, input: Record<string, unknown>): Promise<string> => {
  const out = await $.tool.call({ tool: TOOL_FULL_NAME, ...input } as never)

  return String(out.text ?? out.result)
}
const create = (title = 'Kendi işim'): Record<string, unknown> => ({
  title,
  phases: [
    { title: 'Hazırla', steps: ['Oku', 'Yaz'] },
    { title: 'Bitir', steps: ['Test et'] },
  ],
})
const COMPOSE = { model: 'm', promptModel: 'm', surfaces: [], tools: [], outputStyle: null, traits: [] } as const
const sectionIds = async ($: Engine): Promise<string[]> => (await $.prompt.compose(COMPOSE as never)).sections.map(s => s.id)
const offered = async ($: Engine, agentId?: string): Promise<boolean> =>
  (await $.tool.offer({ tool: TOOL_FULL_NAME, provider: { plugin: 'phasebar', tier: 'user' }, for: 'list', ...(agentId === undefined ? {} : { agentId }) } as never)).isOffered

async function drawn($: Engine): Promise<string> {
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  const text = JSON.stringify(await ui.drawn())
  await ui.unmount()

  return text
}

test('off: tool not registered or offered, no prompt section, and a stray call is refused', async ($, on) => {
  const probe = setup(on)
  await start($)
  expect(probe.registered).toEqual([])
  expect(await offered($)).toBe(false)
  expect(await sectionIds($)).not.toContain(SECTION_ID)
  expect(await call($, create())).toMatch(/^error: progress reporting is off/)
  expect(probe.problems).toEqual([])
})

test('on by setting: tool registered with the short description (schema in the prompt), rule added last as a session section', { options: { reporting: true } }, async ($, on) => {
  const probe = setup(on)
  await start($)
  expect(probe.registered).toEqual(['progress'])
  expect(await offered($)).toBe(true)
  // A subagent is not offered the tool: the bar belongs to the main session.
  expect(await offered($, 'agent-1')).toBe(false)
  const sections = (await $.prompt.compose(COMPOSE as never)).sections
  expect(sections.map(s => s.id)).toEqual(['intro', SECTION_ID])
  expect(sections.at(-1)).toEqual({ id: SECTION_ID, text: RULE_TEXT, scope: 'session' })
  expect(TOOL_DESCRIPTION.length).toBeLessThan(130)
  expect(probe.problems).toEqual([])
})

for (const setting of [false, true]) {
  test(`/phasebar-report switches tool and rule for the next turn (setting ${setting})`, { options: { reporting: setting } }, async ($, on) => {
    const probe = setup(on)
    await start($)
    const has = async (): Promise<[boolean, boolean]> => [await offered($), (await sectionIds($)).includes(SECTION_ID)]
    expect(await has()).toEqual([setting, setting])
    expect(await run($, 'phasebar-report')).toBe(setting ? COMMAND_TEXT.reportOff : COMMAND_TEXT.reportOn)
    expect(await has()).toEqual([!setting, !setting])
    // Registered whenever it was on: once at start (setting on) or when the command turned it on; a stray call follows the state.
    expect(probe.registered).toEqual(['progress'])
    expect((await call($, { done: true })).startsWith('error: progress reporting is off')).toBe(setting)
    await run($, 'phasebar-report')
    expect(await has()).toEqual([setting, setting])
    expect(probe.registered).toEqual(setting ? ['progress', 'progress'] : ['progress'])
    expect(probe.problems).toEqual([])
  })
}

test('a restart of the module state keeps the override: tool state follows it', async ($, on) => {
  setup(on)
  await start($)
  await run($, 'phasebar-report')
  await start($)
  expect(await offered($)).toBe(true)
  expect(await sectionIds($)).toContain(SECTION_ID)
})

test('create builds the bar with the first step active, main-session only', { options: { reporting: true } }, async ($, on) => {
  const probe = setup(on)
  await start($)
  expect(await call($, create())).toBe('ok · 0/3')
  const text = await drawn($)
  expect(text).toContain('"type":"Svg"')
  expect(text).toContain('Oku')
  expect(probe.problems).toEqual([])
})

test('next, set done, failed and retry move the steps; the last one finishes the task', { options: { reporting: true } }, async ($, on) => {
  const probe = setup(on)
  await start($)
  await call($, create())
  expect(await call($, { next: true })).toBe('ok · 1/3')
  expect(await call($, { step: 'Test et', status: 'failed' })).toBe('ok · 1/3')
  expect(await drawn($)).toContain('Test et')
  expect(await call($, { step: 3, status: 'active' })).toBe('ok · 1/3')
  expect(await call($, { next: true })).toBe('ok · 2/3')
  expect(await call($, { step: 'Test et', status: 'done' })).toBe('ok · 3/3')
  expect(await call($, { next: true })).toMatch(/^error: task already done/)
  expect(probe.problems).toEqual([])
})

test('done:true finishes everything', { options: { reporting: true } }, async ($, on) => {
  setup(on)
  await start($)
  await call($, create())
  expect(await call($, { done: true })).toBe('ok · 3/3')
})

test('create while a layer-1 task is unfinished: one bar, shared steps merge', { options: { reporting: true } }, async ($, on) => {
  const probe = setup(on)
  await start($)
  await $.tool.call({ tool: 'ExitPlanMode' })
  await $.agent.spawn({ tool_use_id: 't1', prompt: 'p', description: 'Rota oluştur', subagentType: 'x', parentModel: 'm' } as never)
  const out = await call($, { title: 'Login ekle', phases: [{ title: 'Backend', steps: ['Rota oluştur', 'Şema yaz', 'Test yaz'] }, { title: 'Frontend', steps: ['Form çiz'] }] })
  expect(out).toBe('ok · 0/4')
  const text = await drawn($)
  expect(text).toContain('Rota oluştur')
  // One bar: the drawing is as large as that of a plain single task, not twice it.
  await run($, 'phasebar-clear')
  await call($, create())
  expect(text.length).toBeLessThan((await drawn($)).length * 1.5)
  expect(probe.problems).toEqual([])
})

test('create with no shared title while a task is unfinished leaves it alone; after done it replaces', { options: { reporting: true } }, async ($, on) => {
  const probe = setup(on)
  await start($)
  await call($, create())
  await call($, { next: true })
  expect(await call($, { title: 'Başka', phases: [{ title: 'X', steps: ['Yeni'] }] })).toBe(
    'error: a bar is already tracked (1/3); use {next:true} or {step, status}',
  )
  expect(await drawn($)).not.toContain('Yeni')
  await call($, { done: true })
  expect(await call($, { title: 'Başka', phases: [{ title: 'X', steps: ['Yeni'] }] })).toBe('ok · 0/1')
  expect(probe.problems).toEqual([])
})

test('main-session progress works without any subagent', { options: { reporting: true } }, async ($, on) => {
  setup(on)
  await start($)
  await call($, create())
  expect(await call($, { next: true })).toBe('ok · 1/3')
  expect(await drawn($)).toContain('Yaz')
})

test('bad input returns a short error text and changes nothing', { options: { reporting: true } }, async ($, on) => {
  const probe = setup(on)
  await start($)
  expect(await call($, { next: true })).toMatch(/^error: no task/)
  expect(await call($, { title: 'x', phases: [] })).toMatch(/^error: phases/)
  expect(await call($, { title: 'x', phases: [{ title: 'a', steps: [3] }] })).toMatch(/^error: steps/)
  expect(await call($, {})).toMatch(/^error: use/)
  await call($, create())
  expect(await call($, { step: 'yok', status: 'done' })).toMatch(/^error: unknown step/)
  expect(await call($, { step: 1, status: 'bogus' })).toMatch(/^error: status/)
  expect(await call($, { step: 1 })).toMatch(/^error: status/)
  expect(probe.problems).toEqual([])
})

test('parseReport never throws and trims, caps and cleans the text', () => {
  for (const input of [null, undefined, 5, 'x', [], { phases: 'x' }, { phases: [null] }, { step: {} , status: 'done' }]) {
    expect(parseReport(input).ok).toBe(false)
  }
  const parsed = parseReport({ title: '  a b c d e f  ', phases: [{ title: 'P\u0007', steps: [' s\n1 '] }] })
  expect(parsed.ok).toBe(true)
  if (parsed.ok && parsed.call.kind === 'create') {
    expect(parsed.call.plan.title).toBe('a b c d')
    expect(parsed.call.plan.phases[0]).toEqual({ title: 'P', steps: [{ id: 'p0s0', title: 's 1' }] })
  }
})

test('layer 2 stays cheap: the rule is at most two sentences, every answer to the model is one short line', { options: { reporting: true } }, async ($, on) => {
  setup(on)
  await start($)
  expect(RULE_TEXT.split(/(?<=[.!?])\s+/).length).toBeLessThanOrEqual(2)
  expect(RULE_TEXT.length).toBeLessThan(200)
  for (const input of [create(), { next: true }, { step: 1, status: 'failed' }, { step: 1, status: 'active' }, { done: true }, { next: true }, {}]) {
    const answer = await call($, input)
    expect(answer.includes('\n')).toBe(false)
    expect(answer.length).toBeLessThan(90)
  }
})
