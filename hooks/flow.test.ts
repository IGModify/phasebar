import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { BAND, PLAN, approvePlan, bottoms, desktopSvgBoxes, drawnText, endTurn, finish, settle, spawn, world } from './fixtures'

// The flows a stub engine can prove end to end: edited plan, strip to bar, stall timer, turn ends,
// waiting for input. Live-only parts (themes, real CPU) are listed in COVERAGE.md.

const ORIGINAL = ['# İlk plan', '## Eski aşama', '- Eski adım bir', '- Eski adım iki'].join('\n')
const EDITED = ['# İlk plan', '## Yeni aşama', '- Düzenlenmiş adım bir', '- Düzenlenmiş adım iki', '- Düzenlenmiş adım üç'].join('\n')

test('edited plan: the bar shows the approved (result) titles, not the ones the model proposed', async ($, on) => {
  const w = world(on)
  bottoms(on, { text: EDITED })
  on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: EDITED, planWasEdited: true, isAgent: false } }))
  await $.tool.call({ tool: 'ExitPlanMode', plan: ORIGINAL } as never)
  await settle()

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ plugin: 'phasebar', surface, component: 'AbovePrompt', props: BAND } as never)
    await ui.press({ key: 'collapse' })
    const tree = JSON.stringify(await ui.drawn())
    // The open/closed flag is shared by the surfaces: close it again for the next one.
    await ui.press({ key: 'collapse' })
    await ui.unmount()
    expect(tree).toContain('Yeni aşama')
    expect(tree).toContain('Düzenlenmiş adım üç')
    expect(tree).not.toContain('Eski adım')
    expect(tree).not.toContain('Eski aşama')
  }
  expect(w.errors()).toEqual([])
})

const LONG_PLAN = ['# Kullanıcı kimlik doğrulama sistemini yeniden yaz', '## Hazırlık', '- Oku', '- Çiz', '## Uygulama', '- Yaz', '- Dene', '- Bitir'].join('\n')
const SHORT_PLAN = ['# Login ekle', '## A', '- Bir', '## B', '- Iki'].join('\n')

for (const [name, text] of [['short title', SHORT_PLAN], ['long title', LONG_PLAN]] as const) {
  test(`activity strip to bar keeps the outer box on the desktop (${name}): same Svg sizes and row shape at every width`, async ($, on) => {
    world(on)
    on('tool.call', { tool: 'Read' }, () => ({ result: 'ok' }))
    on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: text, isAgent: false } }))
    await $.tool.call({ tool: 'Read', file_path: '/src/auth.ts' } as never)
    await settle()

    const shape = async (columns: number): Promise<{ boxes: [number, number][]; row: unknown }> => {
      const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: { ...BAND, bodyColumns: columns } } as never)
      const row = (await ui.find({ key: 'progress-row' }))?.props['flexDirection']
      await ui.unmount()

      return { boxes: await desktopSvgBoxes($, { bodyColumns: columns }), row }
    }

    const widths = [30, 40, 50, 60, 70, 80, 100, 120, 160, 220]
    const before = new Map<number, Awaited<ReturnType<typeof shape>>>()
    for (const columns of widths) before.set(columns, await shape(columns))
    expect(JSON.stringify(await drawnText($, 'desktop'))).toContain('Svg')

    await approvePlan($)
    await settle()
    for (const columns of widths) {
      const after = await shape(columns)
      expect(after, `width ${columns}`).toEqual(before.get(columns))
    }
  })

  test(`activity strip to bar keeps the outer box in the terminal (${name}): same bar width and row shape at every width`, async ($, on) => {
    world(on)
    on('tool.call', { tool: 'Read' }, () => ({ result: 'ok' }))
    on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: text, isAgent: false } }))
    await $.tool.call({ tool: 'Read', file_path: '/src/auth.ts' } as never)
    await settle()

    const shape = async (columns: number): Promise<{ barCells: number; row: unknown }> => {
      const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'terminal', component: 'AbovePrompt', props: { ...BAND, bodyColumns: columns } } as never)
      const barCells = (await ui.find({ key: 'bar' }))?.text.length ?? -1
      const row = (await ui.find({ key: 'progress-row' }))?.props['flexDirection']
      await ui.unmount()

      return { barCells, row }
    }

    const widths = [30, 40, 50, 60, 70, 80, 100, 120, 160, 220]
    const before = new Map<number, Awaited<ReturnType<typeof shape>>>()
    for (const columns of widths) before.set(columns, await shape(columns))
    expect(before.get(100)?.barCells).toBeGreaterThan(0)

    await approvePlan($)
    await settle()
    for (const columns of widths) {
      const after = await shape(columns)
      expect(after, `width ${columns}`).toEqual(before.get(columns))
    }
  })
}

async function status($: Engine, surface: 'terminal' | 'desktop' = 'terminal'): Promise<string> {
  return drawnText($, surface, { bodyColumns: 200 })
}

test('stall: bekliyor after stallSeconds of silence (30 s in the last phase), any event clears it', { options: { stallSeconds: 60 } }, async ($, on) => {
  const w = world(on)
  bottoms(on)
  on('tool.call', { tool: 'Read' }, () => ({ result: 'ok' }))
  await approvePlan($)
  await spawn($, 'Rota oluştur')

  await w.clock.advance(55_000)
  expect(await status($)).not.toContain('bekliyor')
  await w.clock.advance(10_000)
  const stalled = await status($)
  expect(stalled).toContain('bekliyor ·')
  expect(stalled).toContain('Rota oluştur')

  await $.tool.call({ tool: 'Read', file_path: '/a.ts' } as never)
  await settle()
  expect(await status($)).not.toContain('bekliyor')

  // Last phase (Frontend): 30 s.
  await finish($, 'Rota oluştur')
  await spawn($, 'Şema yaz')
  await finish($, 'Şema yaz')
  await spawn($, 'Form çiz')
  await w.clock.advance(25_000)
  expect(await status($)).not.toContain('bekliyor')
  await w.clock.advance(10_000)
  expect(await status($)).toContain('bekliyor')
})

test('stall: the threshold follows stallSeconds (clamped to 10 at the least)', { options: { stallSeconds: 20 } }, async ($, on) => {
  const w = world(on)
  bottoms(on)
  await approvePlan($)
  await spawn($, 'Rota oluştur')
  await w.clock.advance(15_000)
  expect(await status($)).not.toContain('bekliyor')
  await w.clock.advance(10_000)
  expect(await status($)).toContain('bekliyor')
})

test('turn end: a main turn with open steps is yourTurn, aborted is paused, the next turn resumes; a subagent turn changes nothing', async ($, on) => {
  const w = world(on)
  bottoms(on)
  await approvePlan($)
  await spawn($, 'Rota oluştur')

  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 'x', reason: 'answer', agentId: 'sub' })
  expect(await status($)).not.toContain('Sıra sende')

  await endTurn($)
  expect(await status($)).toContain('Sıra sende ·')
  await $.turn.start({ turnId: 't2' } as never)
  const resumed = await status($)
  expect(resumed).not.toContain('Sıra sende')
  expect(resumed).not.toContain('Durduruldu')

  await endTurn($, true)
  expect(await status($)).toContain('Durduruldu')
  await $.turn.start({ turnId: 't3', agentId: 'sub' } as never)
  expect(await status($)).toContain('Durduruldu')
  await $.turn.start({ turnId: 't4' } as never)
  expect(await status($)).not.toContain('Durduruldu')

  // A turn end never finishes the bar by itself, and the bar stays (it is not closed by a turn end or time).
  await endTurn($)
  await w.clock.advance(3_600_000)
  expect(await status($)).toContain('Sıra sende')
})

test('failed or stopped agent: Hata state until a retry starts; a retry by the same title makes it running again', async ($, on) => {
  world(on)
  on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: PLAN, isAgent: false } }))
  on('agent.report', () => ({ text: '' }))
  let n = 0
  on('agent.spawn', () => ({ agentId: `retry-${++n}`, model: 'm' }))
  await approvePlan($)
  await spawn($, 'Rota oluştur')
  await $.agent.report({ agentId: 'retry-1', subagentType: 'x', provider: { plugin: 'x', tier: 'user' }, status: 'stopped', text: '' } as never)
  expect(await status($)).toContain('Hata ·')
  await spawn($, 'Rota oluştur')
  const retry = await status($)
  expect(retry).not.toContain('Hata')
  expect(retry).toContain('Rota oluştur')
})

test('AskUserQuestion: Girdi bekliyor while the tool call is open, gone when it returns', async ($, on) => {
  world(on)
  bottoms(on)
  let during = ''
  on('tool.call', { tool: 'AskUserQuestion' }, async () => {
    await settle()
    during = await status($)

    return { result: 'answered' }
  })
  await approvePlan($)
  await $.tool.call({ tool: 'AskUserQuestion' } as never)
  await settle()

  expect(during).toContain('Girdi bekliyor')
  expect(await status($)).not.toContain('Girdi bekliyor')
})

test('ExitPlanMode is open for the person: the old bar says Girdi bekliyor until the answer, then the new plan', async ($, on) => {
  world(on)
  let during = ''
  let calls = 0
  on('tool.call', { tool: 'ExitPlanMode' }, async () => {
    calls += 1
    if (calls === 1) return { result: { plan: PLAN_ONE, isAgent: false } }
    await settle()
    during = await status($)

    return { result: { plan: PLAN_TWO, isAgent: false } }
  })
  await approvePlan($)
  await approvePlan($)
  await settle()
  expect(during).toContain('Girdi bekliyor')
  expect(await status($)).not.toContain('Girdi bekliyor')
})

test('revision through ExitPlanMode: shared title merges, badge shows, done step stays done', async ($, on) => {
  world(on)
  const plans = [PLAN_ONE, PLAN_TWO]
  on('agent.spawn', (_$, e) => ({ agentId: `id-${e.description}`, model: 'm' }))
  on('agent.report', () => ({ text: '' }))
  on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: plans.shift() ?? PLAN_TWO, isAgent: false } }))
  await approvePlan($)
  await spawn($, 'Rota oluştur')
  await finish($, 'Rota oluştur')
  await approvePlan($)
  await settle()
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'terminal', component: 'AbovePrompt', props: BAND } as never)
  await ui.press({ key: 'collapse' })
  const open = JSON.stringify(await ui.drawn())
  await ui.unmount()
  expect(open).toContain('Rota oluştur')
  expect(open).toContain('+')
})

const PLAN_ONE = ['# Login', '## A', '- Rota oluştur', '- Şema yaz'].join('\n')
const PLAN_TWO = ['# Login', '## A', '- Rota oluştur', '- Şema yaz', '- Yeni iş'].join('\n')
