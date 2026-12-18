import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { AgentInfo, On } from 'claude-code'

import { counterText, summaryLine } from './bridge'
import { initialState, reduce } from './engine'
import type { CoreEvent, CoreState } from './engine'
import { parsePlan } from './plan'

const PLAN = ['# Login ekle', '', '## Backend', '- Rota oluştur', '- Oturum ekle', '', '## Frontend', '- Form çiz'].join('\n')

const BAND = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 6,
  bodyColumns: 100,
  scroll: { offset: 0, bodyRows: 5 },
  view: {},
} as const

/** Store writes the plugin made, seen from beneath it; session keys can be made to fail. */
function watchStore(on: On, failSessionWrites: boolean): { held: Map<string, unknown>; toasts: string[] } {
  const held = new Map<string, unknown>()
  const toasts: string[] = []
  mock.clock(on)
  on('session.id', () => ({ value: 's1' }))
  on('turn.complete', () => ({ text: '' }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: held.get(e.key), version: 1 }))
  on('store.set', (_, e) => {
    if (failSessionWrites && e.key.startsWith('session:')) return { deny: 'disk full' }
    held.set(e.key, e.value)

    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    held.delete(e.key)

    return { value: { isDeleted: true, version: 1 } }
  })
  on('store.keys', () => ({ value: [...held.keys()] }))

  return { held, toasts }
}

async function bandText($: Engine, surface: 'terminal' | 'desktop'): Promise<string | undefined> {
  const ui = await $.ui.mount({ plugin: 'phasebar', surface, component: 'AbovePrompt', props: BAND })
  const row = await ui.find({ type: 'Text' })
  // The terminal row is several Texts: read the whole drawn tree, which holds every string.
  const tree = row === undefined ? undefined : JSON.stringify(await ui.drawn())
  await ui.unmount()

  return tree
}

test('an approved ExitPlanMode plan becomes the task and is saved for the session', async ($, on) => {
  const { held: written } = watchStore(on, false)
  on('tool.call', () => ({ result: { plan: PLAN, isAgent: false } }))

  await $.tool.call({ tool: 'ExitPlanMode' })

  const text = await bandText($, 'terminal')
  expect(text).toContain('░')
  expect(text).not.toContain('adım bitti')
  expect([...written.keys()].some(key => key.startsWith('session:'))).toBe(true)
})

test('a hook whose own work throws still returns next as given, and records the error', async ($, on) => {
  const { held: written, toasts } = watchStore(on, true)
  on('tool.call', () => ({ result: { plan: PLAN, isAgent: false }, text: 'engine answer' }))

  const ran = await $.tool.call({ tool: 'ExitPlanMode' })

  expect(ran.text).toBe('engine answer')
  expect(JSON.stringify(written.get('errors'))).toContain('disk full')
  expect(toasts.some(text => text.startsWith('phasebar: '))).toBe(true)
})

test('a subagent turn.complete changes nothing; a main one with open steps is yourTurn', async ($, on) => {
  watchStore(on, false)
  on('tool.call', () => ({ result: { plan: PLAN, isAgent: false } }))
  await $.tool.call({ tool: 'ExitPlanMode' })

  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', agentId: 'a1' })
  expect(await bandText($, 'terminal')).toContain('░')
  expect(await bandText($, 'terminal')).not.toContain('Sıra sende')

  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' })
  expect(await bandText($, 'terminal')).toContain('Sıra sende')
})

async function drawn($: Engine, surface: 'terminal' | 'desktop' | 'vscode'): Promise<string> {
  const ui = await $.ui.mount({ plugin: 'phasebar', surface, component: 'AbovePrompt', props: BAND })
  // A surface the mod draws nothing on has nothing drawn by the plugin: the engine's own element is read.
  const tree = JSON.stringify(await ui.drawn())
  await ui.unmount()

  return tree
}

test('terminal draws the block-character row, not the temporary summary text, and vscode keeps the text', async ($, on) => {
  watchStore(on, false)
  on('tool.call', () => ({ result: { plan: PLAN, isAgent: false } }))
  expect(await bandText($, 'terminal')).toBeUndefined()
  await $.tool.call({ tool: 'ExitPlanMode' })

  const tree = await drawn($, 'terminal')
  expect(tree).not.toContain('adım bitti')
  expect(tree).not.toContain('"type":"Svg"')
  // Bar of block characters, the status mark, and the collapse and close buttons.
  expect(tree).toContain('░')
  expect(tree).toContain('●')
  expect(tree).toContain('▸')
  expect(tree).toContain('✕')
  // The temporary row was one Text holding "counter · status"; the new counter sits in its own Text.
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'terminal', component: 'AbovePrompt', props: BAND })
  expect(await ui.find({ type: 'Text', text: 'Aşama' })).toBeUndefined()
  expect(await ui.find({ key: 'collapse' })).toBeDefined()
  await ui.unmount()
  const vscode = await drawn($, 'vscode')
  expect(vscode).not.toContain('░')
  expect(vscode).not.toContain('░')
})

test('terminal status word is never truncated at 60 columns (two-line row)', async ($, on) => {
  watchStore(on, false)
  on('tool.call', () => ({ result: { plan: PLAN, isAgent: false } }))
  await $.tool.call({ tool: 'ExitPlanMode' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' })
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'terminal', component: 'AbovePrompt', props: { ...BAND, bodyColumns: 60 } })
  const tree = JSON.stringify(await ui.drawn())
  await ui.unmount()
  expect(tree).toContain('Rota oluştur')
  // The counter is its own Text with no cutting wrap (default wrap), in a Box that never shrinks, on the second line.
  expect(tree).toContain('{"key":"fixed","flexShrink":0},"children":[{"type":"Text","props":{"weight":"bold"},"children":["Sıra sende ·"]}')
  expect(tree).toContain('"flexDirection":"column"')
})

test('desktop draws the compact row: an Svg bar whose alt is the label, buttons that hide and toggle', async ($, on) => {
  watchStore(on, false)
  on('tool.call', () => ({ result: { plan: PLAN, isAgent: false } }))
  expect(await drawn($, 'desktop')).not.toContain('"type":"Svg"')
  await $.tool.call({ tool: 'ExitPlanMode' })

  const tree = await drawn($, 'desktop')
  expect(tree).toContain('"type":"Svg"')
  expect(tree).toContain('"alt":"Aşama 1/2 · 0/3 adım bitti')
  expect(tree).toContain('<title>Aşama 1/2 · 0/3 adım bitti</title>')
  expect(tree).toContain('<svg')
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: BAND })
  expect(JSON.stringify(await ui.drawn())).toContain('▸')
  await ui.press({ key: 'collapse' })
  expect(JSON.stringify(await ui.drawn())).toContain('▾')
  await ui.press({ key: 'close' })
  expect(JSON.stringify(await ui.drawn())).not.toContain('"type":"Svg"')
  await $.tool.call({ tool: 'ExitPlanMode' })
  await ui.redraw()
  expect(JSON.stringify(await ui.drawn())).toContain('"type":"Svg"')
  await ui.unmount()
})

test('session.state waiting shows Girdi bekliyor, and busy puts it back', async ($, on) => {
  watchStore(on, false)
  on('session.state', () => ({ status: 'waiting' }))
  on('tool.call', () => ({ result: { plan: PLAN, isAgent: false } }))
  await $.tool.call({ tool: 'ExitPlanMode' })

  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  expect(await bandText($, 'terminal')).toContain('Girdi bekliyor')

  await $.session.state({ status: 'busy' })
  expect(await bandText($, 'terminal')).not.toContain('Girdi bekliyor')
  expect(await bandText($, 'terminal')).not.toContain('Girdi bekliyor')
})

test('session.start on a hot reload keeps an agent the engine lists as alive', async ($, on) => {
  const { held } = watchStore(on, false)
  const live: AgentInfo = {
      id: 'a1', description: 'd', type: 'x', status: 'running', kind: 'local_agent', taskStatus: 'running', label: 'l',
      startTime: 0, cwd: '/', tokenCount: 0, tokenSamples: [], hasRow: false,
  }
  on('agent.list', () => ({ value: [live] }))
  on('session.start', () => ({ cwd: '/' }))
  on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: PLAN, isAgent: false } }))
  on('agent.spawn', () => ({ model: 'm', agentId: 'a1' }))
  await $.tool.call({ tool: 'ExitPlanMode' })
  await $.agent.spawn({
    tool_use_id: 't', prompt: 'p', description: 'Rota oluştur', subagentType: 'x', provider: { plugin: 'x', tier: 'user' },
    parentModel: 'm', background: true, fork: false,
  })

  await $.session.start({ cwd: '/', surface: null, isInteractive: true })
  expect(await bandText($, 'terminal')).toContain('1 ajan')
  expect(JSON.stringify(held.get('session:s1'))).toContain('"running"')
})

const PLAN_B = parsePlan(['# Görev', '', '## Aşama 1', '- Rota oluştur', '- Oturum ekle', '', '## Aşama 2', '- Özet yaz'].join('\n'))

function runB(events: CoreEvent[]): CoreState {
  if (PLAN_B === null) throw new Error('plan')

  return events.reduce(reduce, reduce(initialState(), { type: 'plan', plan: PLAN_B, at: 1 }))
}

const DONE_TWO: CoreEvent[] = [
  { type: 'spawn', agentId: 'a1', description: 'Rota oluştur', subagentType: 'x', at: 2 },
  { type: 'report', agentId: 'a1', status: 'completed', at: 3 },
  { type: 'spawn', agentId: 'a2', description: 'Oturum ekle', subagentType: 'x', at: 4 },
  { type: 'report', agentId: 'a2', status: 'completed', at: 5 },
]

test('running row: phase of the active step, steps done, active step title', () => {
  const core = runB([...DONE_TWO, { type: 'spawn', agentId: 'a3', description: 'Özet yaz', subagentType: 'x', at: 6 }])

  expect(summaryLine(core)).toBe('Özet yaz · 1 ajan')
})

test('running row without an active step omits the title', () => {
  expect(summaryLine(runB(DONE_TWO))).toBeNull()
})

test('yourTurn row names the next open step; other statuses keep their label', () => {
  const idle = runB([...DONE_TWO, { type: 'turnComplete', isAborted: false, at: 6 }])
  expect(summaryLine(idle)).toBe('Sıra sende · Özet yaz')

  const paused = runB([...DONE_TWO, { type: 'turnComplete', isAborted: true, at: 6 }])
  expect(summaryLine(paused)).toBe('Durduruldu')

  const finished = runB([...DONE_TWO, { type: 'spawn', agentId: 'a3', description: 'Özet yaz', subagentType: 'x', at: 6 }, { type: 'report', agentId: 'a3', status: 'completed', at: 7 }])
  expect(summaryLine(finished)).toBe('Bitti')
  if (finished.task !== null) expect(counterText(finished.task)).toBe('Aşama 2/2 · 3/3 adım bitti')
})
