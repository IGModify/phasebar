import { expect, test } from 'claude-code/testing'

import { BAND, PLAN, approvePlan, drawnText, finish, settle, spawn, world } from './fixtures'

// Subagents launched in one message fire their events together. Every event reads state as of its own
// dispatch, so the mod must not reduce over that snapshot: no agent row may be lost or left running.

const NAMES = ['Rota oluştur', 'Şema yaz', 'Form çiz'] as const

// The test runtime has setTimeout; the kit's typings do not declare it.
declare function setTimeout(handler: () => void, ms?: number): unknown

const pause = (ms: number): Promise<void> =>
  new Promise<void>(resolve => {
    setTimeout(resolve, ms)
  })

/** The bottoms answer after a short pause, so the events overlap the way a real batch of agents does. */
async function setup(on: Parameters<typeof world>[0]): Promise<ReturnType<typeof world>> {
  const w = world(on)
  on('session.start', () => ({ cwd: '/' }))
  on('turn.start', () => ({ turnId: 'tt' }))
  on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: PLAN, isAgent: false } }))
  on('agent.spawn', async (_$, e) => {
    await pause(e.description.length % 3)

    return { agentId: `id-${e.description}`, model: 'sonnet' }
  })
  on('agent.report', async (_$, e) => {
    await pause(e.agentId.length % 3)

    return { text: '' }
  })

  return w
}

async function agentsDone($: Parameters<typeof drawnText>[0]): Promise<string> {
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: { ...BAND, bodyColumns: 200 } } as never)
  await ui.press({ key: 'collapse' })
  const text = JSON.stringify(await ui.drawn())
  await ui.unmount()

  return text
}

test('3 spawns at once, then 3 reports at once: every agent row ends completed', async ($, on) => {
  const w = await setup(on)
  await approvePlan($)
  await Promise.all(NAMES.map(name => spawn($, name)))
  await settle()
  await Promise.all(NAMES.map(name => finish($, name)))
  await settle()

  const tree = await agentsDone($)
  for (const name of NAMES) expect(tree, name).toContain(name)
  expect(tree).not.toContain('"running"')
  // All three steps done: the task itself finished (the success mark).
  expect(await drawnText($, 'terminal')).toContain('✓')
  expect(w.errors()).toEqual([])
})

test('interleaved: report of #1 before spawn of #3, all completed', async ($, on) => {
  const w = await setup(on)
  await approvePlan($)
  await Promise.all([spawn($, NAMES[0]), spawn($, NAMES[1])])
  await Promise.all([finish($, NAMES[0]), spawn($, NAMES[2]), finish($, NAMES[1])])
  await Promise.all([finish($, NAMES[2])])
  await settle()

  const tree = await agentsDone($)
  for (const name of NAMES) expect(tree, name).toContain(name)
  expect(tree).not.toContain('running')
  expect(await drawnText($, 'terminal')).toContain('✓')
  expect(w.errors()).toEqual([])
})
