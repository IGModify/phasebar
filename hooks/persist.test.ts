import { expect, test } from 'claude-code/testing'

import { parseStored, persist, report } from './bridge'
import type { ErrorRecord } from './bridge'
import { initialState, reduce } from './engine'
import type { CoreEvent, CoreState } from './engine'
import { PLAN, approvePlan, bottoms, drawnText, fakeEngine, settle, spawn, start, world } from './fixtures'
import { parsePlan } from './plan'

// Persistence: what is saved, what comes back, the caps, resume versus hot reload.

function plan(text: string): CoreEvent {
  const parsed = parsePlan(text)
  if (parsed === null) throw new Error('expected a plan')

  return { type: 'plan', plan: parsed, at: 1 }
}

const run = (events: CoreEvent[], from: CoreState = initialState()): CoreState => events.reduce(reduce, from)
const clone = (state: CoreState): CoreState => JSON.parse(JSON.stringify(state)) as CoreState

const spawned = (agentId: string, description: string, at: number): CoreEvent => ({ type: 'spawn', agentId, description, subagentType: 'x', model: 'sonnet', at })

test('persist -> parseStored round-trips every kind of state', () => {
  const revised = run([
    plan(PLAN),
    spawned('a1', 'Rota oluştur', 2),
    { type: 'report', agentId: 'a1', status: 'completed', at: 3 },
    spawned('a2', 'Şema yaz', 4),
    { type: 'tool', agentId: 'a2', label: 'Edit a.ts', at: 5 },
    plan(['# Login ekle', '## Backend', '- Şema yaz', '- Yeni adım'].join('\n')),
  ])
  const states: CoreState[] = [
    initialState(),
    { ...initialState(), activity: 'Read auth.ts', lastEventAt: 7 },
    run([plan(PLAN)]),
    revised,
    run([plan(PLAN), spawned('a1', 'Rota oluştur', 2), { type: 'report', agentId: 'a1', status: 'failed', at: 3 }, { type: 'turnComplete', isAborted: true, at: 4 }]),
  ]
  for (const state of states) expect(parseStored(clone(state))).toEqual(clone(state))
  // The revision's markers survive the trip.
  const json = JSON.stringify(revised)
  expect(json).toContain('removedInRevision')
  expect(json).toContain('addedInRevision')
})

test('parseStored refuses anything that is not a saved state', () => {
  for (const value of [undefined, null, 5, 'x', [], {}, { task: 5, agents: [], lastEventAt: 1 }, { task: null, agents: {}, lastEventAt: 1 }, { task: null, agents: [] }, { task: {}, agents: [], lastEventAt: 1 }]) {
    expect(parseStored(value)).toBeNull()
  }
  expect(parseStored({ task: null, agents: [], lastEventAt: 1, activity: 5 })?.activity).toBeNull()
})

test('persist keeps the newest 20 sessions, oldest first, and deletes the dropped ones', async () => {
  const fake = fakeEngine()
  const core = run([plan(PLAN)])
  for (let i = 0; i < 25; i++) await persist(fake.$, `s${i}`, core)

  const index = fake.held.get('sessionIndex') as string[]
  expect(index).toHaveLength(20)
  expect(index[0]).toBe('s5')
  expect(index[19]).toBe('s24')
  for (let i = 0; i < 5; i++) expect(fake.held.has(`session:s${i}`)).toBe(false)
  for (let i = 5; i < 25; i++) expect(fake.held.has(`session:s${i}`)).toBe(true)

  // Saving the last session again leaves the index alone; an older one moves to the end without a deletion.
  await persist(fake.$, 's24', core)
  expect(fake.held.get('sessionIndex')).toBe(index)
  await persist(fake.$, 's10', core)
  const moved = fake.held.get('sessionIndex') as string[]
  expect(moved).toHaveLength(20)
  expect(moved[19]).toBe('s10')
  expect(moved.filter(item => item === 's10')).toHaveLength(1)
  expect(fake.held.has('session:s5')).toBe(true)
})

test('errors: capped at 50 (newest kept), in call order even when they arrive together', async () => {
  const fake = fakeEngine(42)
  for (let i = 0; i < 60; i++) await report(fake.$, 'where', new Error(`e${i}`))
  const list = fake.held.get('errors') as ErrorRecord[]
  expect(list).toHaveLength(50)
  expect(list[0]?.message).toBe('e10')
  expect(list[49]?.message).toBe('e59')
  expect(list[0]).toEqual({ at: 42, where: 'where', message: 'e10' })

  const together = fakeEngine()
  await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => report(together.$, 'w', new Error(`n${n}`))))
  expect((together.held.get('errors') as ErrorRecord[]).map(item => item.message)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9', 'n10'])
})

test('report: toast and message are short and clean; each failing step falls back to the next, none throws', async () => {
  const fake = fakeEngine()
  expect(await report(fake.$, 'x', new Error(`bad\u0007\u001b[31m ${'y'.repeat(400)}`))).toBe(true)
  expect(fake.toasts[0]?.length).toBeLessThanOrEqual(160)
  const record = (fake.held.get('errors') as ErrorRecord[])[0]
  expect(record?.message.length).toBeLessThanOrEqual(200)
  expect(record?.message).not.toContain('\u0007')

  fake.fail.toast = true
  expect(await report(fake.$, 'x', 'plain string')).toBe(true)
  expect((fake.held.get('errors') as ErrorRecord[]).at(-1)?.message).toBe('plain string')

  fake.fail.storeGet = true
  expect(await report(fake.$, 'x', new Error('boom'))).toBe(false)
  expect(fake.statuses[0]).toContain('not saved')

  fake.fail.status = true
  expect(await report(fake.$, 'x', new Error('boom'))).toBe(false)
  fake.fail.storeGet = false
  fake.fail.storeSet = true
  expect(await report(fake.$, 'x', new Error('boom'))).toBe(false)
})

// ---- the hooks: save on events, resume, hot reload ----

test('the state is saved after plan, spawn and report events (not after tool labels); the session index lists it', async ($, on) => {
  const w = world(on)
  bottoms(on)
  on('tool.call', { tool: 'Read' }, () => ({ result: 'ok' }))
  await approvePlan($)
  await settle()
  expect(JSON.stringify(w.held.get('session:s1'))).toContain('Login ekle')
  expect(w.held.get('sessionIndex')).toEqual(['s1'])

  const saved = w.held.get('session:s1')
  await $.tool.call({ tool: 'Read', file_path: '/a.ts' } as never)
  await settle()
  expect(w.held.get('session:s1')).toBe(saved)

  await spawn($, 'Rota oluştur')
  await settle()
  expect(JSON.stringify(w.held.get('session:s1'))).toContain('"running"')
  expect(w.errors()).toEqual([])
})

function savedLive(): CoreState {
  return run([plan(PLAN), spawned('id-Rota oluştur', 'Rota oluştur', 2), { type: 'tool', label: 'Bash ls', at: 3 }])
}

test('resume: the saved bar comes back; the agent that is gone is stopped and it is the person\'s turn', async ($, on) => {
  const w = world(on, { seed: { 'session:s1': clone(savedLive()), sessionIndex: ['s1'] } })
  bottoms(on)
  expect(await drawnText($, 'terminal')).not.toContain('Login ekle')

  await start($)
  const text = await drawnText($, 'terminal')
  expect(text).toContain('Login ekle')
  expect(text).toContain('Sıra sende ·')
  expect(text).toContain('Rota oluştur')
  expect(text).not.toContain('1 ajan')
  expect(text).not.toContain('Bash ls')
  const saved = JSON.stringify(w.held.get('session:s1'))
  expect(saved).toContain('"stopped"')
  expect(saved).not.toContain('"status":"running"')
  expect(w.errors()).toEqual([])
})

test('resume: another session\'s saved bar does not show up', async ($, on) => {
  world(on, { seed: { 'session:other': clone(savedLive()), sessionIndex: ['other'] } })
  bottoms(on)
  await start($)
  expect(await drawnText($, 'terminal')).not.toContain('Login ekle')
})

test('resume: a finished bar that was left behind leaves when its doneSeconds are over', async ($, on) => {
  const done = run([
    plan(PLAN),
    spawned('a1', 'Rota oluştur', 2),
    { type: 'report', agentId: 'a1', status: 'completed', at: 3 },
    spawned('a2', 'Şema yaz', 4),
    { type: 'report', agentId: 'a2', status: 'completed', at: 5 },
    spawned('a3', 'Form çiz', 6),
    { type: 'report', agentId: 'a3', status: 'completed', at: 500 },
  ])
  expect(done.task?.status).toBe('done')
  const w = world(on, { seed: { 'session:s1': clone(done), sessionIndex: ['s1'] } })
  bottoms(on)
  await start($)
  expect(await drawnText($, 'terminal')).toContain('✓')
  await w.clock.advance(58_000)
  expect(await drawnText($, 'terminal')).toContain('✓')
  await w.clock.advance(3_000)
  await settle()
  expect(await drawnText($, 'terminal')).not.toContain('✓')
})

test('hot reload: a paused agent counts as alive and stays; one the engine no longer lists is stopped without giving the turn away', async ($, on) => {
  const w = world(on, { alive: [{ id: 'id-Rota oluştur', taskStatus: 'paused' }] })
  bottoms(on)
  await approvePlan($)
  await spawn($, 'Rota oluştur')
  await settle()
  await start($)
  expect(await drawnText($, 'terminal')).toContain('1 ajan')

  expect(JSON.stringify(w.held.get('session:s1'))).toContain('"running"')
})

test('hot reload: an agent that ended in the gap is stopped; nobody takes the turn (no yourTurn)', async ($, on) => {
  const w = world(on, { alive: [] })
  bottoms(on)
  await approvePlan($)
  await spawn($, 'Rota oluştur')
  await settle()
  await start($)
  const text = await drawnText($, 'terminal')
  expect(text).not.toContain('1 ajan')
  expect(text).not.toContain('Sıra sende')
  expect(JSON.stringify(w.held.get('session:s1'))).toContain('"stopped"')
})
