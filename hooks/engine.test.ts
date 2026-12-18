import { expect, test } from 'claude-code/testing'

import { activeStep, checkModelPlan, initialState, nextOpenStep, normalizeTitle, progress, reduce, stepDurationMs } from './engine'
import type { CoreEvent, CoreState } from './engine'
import { parsePlan } from './plan'
import type { ParsedPlan } from './plan'
import type { Step, Task } from '../types'

function mustPlan(text: string): ParsedPlan {
  const plan = parsePlan(text)
  if (plan === null) throw new Error('expected a plan')

  return plan
}

const PLAN_A = mustPlan(['# Login ekle', '', '## Backend', '- Rota oluştur', '- Oturum ekle', '', '## Frontend', '- Form çiz', '- Gönderimi bağla'].join('\n'))

function run(events: CoreEvent[], from: CoreState = initialState()): CoreState {
  return events.reduce((state, event) => reduce(state, event), from)
}

function taskOf(state: CoreState): Task {
  if (state.task === null) throw new Error('expected a task')

  return state.task
}

function steps(state: CoreState): Step[] {
  return taskOf(state).phases.flatMap(phase => phase.steps)
}

function stepBy(state: CoreState, title: string): Step {
  const step = steps(state).find(s => s.title === title)
  if (step === undefined) throw new Error(`missing step ${title}`)

  return step
}

function spawn(agentId: string, description: string, at: number): CoreEvent {
  return { type: 'spawn', agentId, description, subagentType: 'general-purpose', at }
}

function report(agentId: string, status: 'completed' | 'failed' | 'stopped', at: number): CoreEvent {
  return { type: 'report', agentId, status, at }
}

const plan = (p: ParsedPlan, at = 1): CoreEvent => ({ type: 'plan', plan: p, at })

test('title match claims the right step and completion marks it done', async () => {
  const state = run([plan(PLAN_A), spawn('a1', 'Form çiz', 10)])
  expect(stepBy(state, 'Form çiz').status).toBe('active')
  expect(stepBy(state, 'Form çiz').agentId).toBe('a1')
  expect(stepBy(state, 'Rota oluştur').status).toBe('pending')
  expect(state.agents[0]?.stepId).toBe(stepBy(state, 'Form çiz').id)
  expect(taskOf(state).matchMode).toBe('title')
  expect(activeStep(state.task)?.title).toBe('Form çiz')

  const done = reduce(state, report('a1', 'completed', 20))
  expect(stepBy(done, 'Form çiz').status).toBe('done')
  expect(stepBy(done, 'Form çiz').endedAt).toBe(20)
  expect(done.agents[0]?.status).toBe('completed')
  expect(progress(done.task).doneSteps).toBe(1)
})

test('Turkish titles match across case and diacritics', async () => {
  expect(normalizeTitle('İşlem')).toBe('islem')
  expect(normalizeTitle('ILIK')).toBe('ilik')
  expect(normalizeTitle('ılık')).toBe('ilik')
  expect(normalizeTitle('Şğçöü')).toBe('sgcou')
  expect(normalizeTitle('  **Kod**   `ekle`  ')).toBe('kod ekle')

  const turkish = mustPlan(['# Plan', '## A', '- İşlem kaydını güncelle', '- Iğdır şubesi ılık su'].join('\n'))
  const state = run([
    plan(turkish),
    spawn('a1', 'işlem kaydını güncelle', 2),
    spawn('a2', 'igdir subesi ilik su', 3),
  ])
  expect(stepBy(state, 'İşlem kaydını güncelle').agentId).toBe('a1')
  expect(stepBy(state, 'Iğdır şubesi ılık su').agentId).toBe('a2')
})

test('fallback assigns the first unclaimed step at spawn', async () => {
  const state = run([plan(PLAN_A), spawn('a1', 'bambaşka bir açıklama', 2)])
  expect(stepBy(state, 'Rota oluştur').agentId).toBe('a1')
  expect(taskOf(state).matchMode).toBe('order')

  const second = reduce(state, spawn('a2', 'başka bir şey', 3))
  expect(stepBy(second, 'Oturum ekle').agentId).toBe('a2')
  expect(stepBy(second, 'Form çiz').status).toBe('pending')
})

test('parallel spawns finishing in reverse order mark the right steps', async () => {
  const state = run([
    plan(PLAN_A),
    spawn('a1', 'Rota oluştur', 2),
    spawn('a2', 'Oturum ekle', 3),
    spawn('a3', 'Form çiz', 4),
    report('a3', 'completed', 10),
    report('a2', 'completed', 11),
  ])
  expect(stepBy(state, 'Form çiz').status).toBe('done')
  expect(stepBy(state, 'Oturum ekle').status).toBe('done')
  expect(stepBy(state, 'Rota oluştur').status).toBe('active')
  expect(stepBy(state, 'Gönderimi bağla').status).toBe('pending')
})

test('helper agent after a title match gets no step', async () => {
  const state = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 2), spawn('h1', 'kod tabanını araştır', 3)])
  expect(state.agents[1]?.stepId).toBeUndefined()
  expect(steps(state).filter(s => s.agentId !== undefined).length).toBe(1)
})

test('failed and stopped mark the step and task as error', async () => {
  for (const status of ['failed', 'stopped'] as const) {
    const state = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 2), report('a1', status, 5)])
    expect(stepBy(state, 'Rota oluştur').status).toBe('error')
    expect(taskOf(state).status).toBe('error')
    expect(state.agents[0]?.status).toBe(status)
  }
})

test('last step done finishes the task; turnComplete with all done finishes it', async () => {
  const one = mustPlan(['# Tek', '## A', '- Bir', '- Iki'].join('\n'))
  let state = run([plan(one), spawn('a1', 'Bir', 2), spawn('a2', 'Iki', 3), report('a1', 'completed', 4)])
  expect(taskOf(state).status).toBe('running')
  state = reduce(state, report('a2', 'completed', 9))
  expect(taskOf(state).status).toBe('done')
  expect(taskOf(state).endedAt).toBe(9)

  // Plan with a step that has no agent: finished only through turnComplete rules.
  const partial = run([plan(one), spawn('a1', 'Bir', 2), report('a1', 'completed', 4), { type: 'turnComplete', isAborted: false, at: 5 }])
  expect(taskOf(partial).status).toBe('yourTurn')
  const all = mapAllDone(partial)
  const finished = reduce(all, { type: 'turnComplete', isAborted: false, at: 20 })
  expect(taskOf(finished).status).toBe('done')
  expect(taskOf(finished).endedAt).toBe(20)

  // A new plan after done starts a fresh task.
  const fresh = reduce(finished, plan(PLAN_A, 30))
  expect(taskOf(fresh).status).toBe('running')
  expect(progress(fresh.task).doneSteps).toBe(0)
})

function mapAllDone(state: CoreState): CoreState {
  const t = taskOf(state)

  return {
    ...state,
    task: { ...t, phases: t.phases.map(p => ({ ...p, steps: p.steps.map((s): Step => ({ ...s, status: 'done' })) })) },
  }
}

test('stall uses the last-phase threshold and any event resumes', async () => {
  const state = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 1000)])
  const tick = (at: number): CoreEvent => ({ type: 'tick', at, stallMs: 60000, lastPhaseStallMs: 30000 })

  expect(taskOf(reduce(state, tick(1000 + 45000))).status).toBe('running')
  expect(reduce(state, tick(1000 + 45000)).lastEventAt).toBe(1000)
  const stalled = reduce(state, tick(1000 + 60000))
  expect(taskOf(stalled).status).toBe('stalled')

  const last = run([plan(PLAN_A), spawn('a1', 'Form çiz', 1000)])
  expect(taskOf(reduce(last, tick(1000 + 30000))).status).toBe('stalled')

  const woke = reduce(stalled, { type: 'tool', label: 'Edit', at: 70000 })
  expect(taskOf(woke).status).toBe('running')
  expect(woke.lastEventAt).toBe(70000)
})

test('awaitingInput on and off restores the previous status', async () => {
  const state = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 1)])
  const waiting = reduce(state, { type: 'awaitingInput', on: true, at: 5 })
  expect(taskOf(waiting).status).toBe('awaitingInput')
  expect(taskOf(reduce(waiting, { type: 'awaitingInput', on: false, at: 6 })).status).toBe('running')

  const stalled = reduce(state, { type: 'tick', at: 100000, stallMs: 1000, lastPhaseStallMs: 1000 })
  expect(taskOf(stalled).status).toBe('stalled')
  const waitingFromStall = reduce(stalled, { type: 'awaitingInput', on: true, at: 100001 })
  expect(taskOf(waitingFromStall).status).toBe('awaitingInput')
  expect(taskOf(reduce(waitingFromStall, { type: 'awaitingInput', on: false, at: 100002 })).status).toBe('running')
})

test('tool events set subagent currentTool or main activity', async () => {
  const state = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 1)])
  const sub = reduce(state, { type: 'tool', agentId: 'a1', label: 'auth.ts düzenleniyor', at: 2 })
  expect(sub.agents[0]?.currentTool).toBe('auth.ts düzenleniyor')
  expect(sub.activity).toBeNull()

  const main = reduce(sub, { type: 'tool', label: 'Dosya okunuyor', at: 3 })
  expect(main.activity).toBe('Dosya okunuyor')
  expect(main.agents[0]?.currentTool).toBe('auth.ts düzenleniyor')

  const unknown = reduce(main, { type: 'tool', agentId: 'nope', label: 'x', at: 4 })
  expect(unknown.agents).toEqual(main.agents)

  const ended = reduce(main, report('a1', 'completed', 5))
  expect(ended.agents[0]?.currentTool).toBeUndefined()
  expect(reduce(ended, { type: 'clear', at: 6 }).task).toBeNull()
})

const turnDone = (at: number, isAborted = false): CoreEvent => ({ type: 'turnComplete', isAborted, at })

test('non-aborted turn end with open steps is yourTurn, next open step, turnStart resumes', async () => {
  const state = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 2), report('a1', 'completed', 3), turnDone(4)])
  expect(taskOf(state).status).toBe('yourTurn')
  expect(nextOpenStep(state.task)?.title).toBe('Oturum ekle')
  const back = reduce(state, { type: 'turnStart', at: 5 })
  expect(taskOf(back).status).toBe('running')
  expect(nextOpenStep(initialState().task)).toBeNull()
})

test('aborted turn end is paused and turnStart resumes', async () => {
  const state = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 2), { type: 'tool', agentId: 'a1', label: 'x', at: 3 }, turnDone(4, true)])
  expect(taskOf(state).status).toBe('paused')
  expect(state.agents[0]?.currentTool).toBeUndefined()
  expect(taskOf(reduce(state, { type: 'turnStart', at: 5 })).status).toBe('running')
})

test('done only when the last open step is done, never by turn end', async () => {
  const two = mustPlan(['# T', '## A', '- Bir', '- Iki'].join('\n'))
  let state = run([plan(two), spawn('a1', 'Bir', 2), report('a1', 'completed', 3), turnDone(4)])
  expect(taskOf(state).status).toBe('yourTurn')
  state = run([spawn('a2', 'Iki', 5)], state)
  expect(taskOf(state).status).toBe('yourTurn')
  state = reduce(state, report('a2', 'completed', 6))
  expect(taskOf(state).status).toBe('done')
  expect(taskOf(state).endedAt).toBe(6)
})

test('failed step reclaimed by title: active, done, attempts and duration summed', async () => {
  let state = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 100), report('a1', 'failed', 150)])
  expect(stepBy(state, 'Rota oluştur').status).toBe('error')
  state = run([spawn('a2', 'rota olustur', 200)], state)
  expect(stepBy(state, 'Rota oluştur').status).toBe('active')
  expect(stepBy(state, 'Rota oluştur').agentId).toBe('a2')
  expect(stepBy(state, 'Rota oluştur').attempts).toBe(2)
  expect(taskOf(state).status).toBe('running')
  state = reduce(state, report('a2', 'completed', 230))
  const step = stepBy(state, 'Rota oluştur')
  expect(step.status).toBe('done')
  expect(step.attemptLog?.map(a => a.status)).toEqual(['failed', 'completed'])
  expect(stepDurationMs(step, 9999)).toBe(50 + 30)
})

test('fallback mode reclaims an errored step first', async () => {
  let state = run([plan(PLAN_A), spawn('a1', 'xx', 1), report('a1', 'stopped', 2)])
  expect(stepBy(state, 'Rota oluştur').status).toBe('error')
  state = reduce(state, spawn('a2', 'yy', 3))
  expect(stepBy(state, 'Rota oluştur').agentId).toBe('a2')
  expect(stepBy(state, 'Rota oluştur').attempts).toBe(2)
  expect(stepBy(state, 'Oturum ekle').status).toBe('pending')
})

test('derived error clears when a retry starts and returns when it fails again', async () => {
  let state = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 1), report('a1', 'failed', 2)])
  expect(taskOf(state).status).toBe('error')
  state = reduce(state, spawn('a2', 'Rota oluştur', 3))
  expect(taskOf(state).status).toBe('running')
  state = reduce(state, report('a2', 'failed', 4))
  expect(taskOf(state).status).toBe('error')
  expect(stepBy(state, 'Rota oluştur').attempts).toBe(2)
})

test('two parallel agents on one step: failed one does not error it, completed one finishes it', async () => {
  let state = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 1), spawn('a2', 'Rota oluştur', 2)])
  expect(state.agents.map(a => a.stepId)).toEqual([stepBy(state, 'Rota oluştur').id, stepBy(state, 'Rota oluştur').id])
  expect(stepBy(state, 'Rota oluştur').attemptLog?.length).toBe(2)
  state = reduce(state, report('a1', 'failed', 3))
  expect(stepBy(state, 'Rota oluştur').status).toBe('active')
  expect(taskOf(state).status).toBe('running')
  state = reduce(state, report('a2', 'completed', 4))
  expect(stepBy(state, 'Rota oluştur').status).toBe('done')
  expect(taskOf(state).status).toBe('running')
})

const REVISED = mustPlan(
  ['# Login ekle', '## Backend', '- Rota oluştur', '- Test yaz', '- Oturum ekle', '## Frontend', '- Gönderimi bağla', '- Form çiz', '## Yayın', '- Deploy et'].join('\n'),
)

test('revision merges: new order, inserted steps badge, matched steps keep state', async () => {
  const before = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 0), report('a1', 'completed', 10000), spawn('a2', 'Form çiz', 11000)])
  const oldIds = steps(before).map(s => s.id)
  const after = reduce(before, plan(REVISED, 50000))
  const t = taskOf(after)
  expect(t.phases.map(p => p.steps.map(s => s.title))).toEqual([
    ['Rota oluştur', 'Test yaz', 'Oturum ekle'],
    ['Gönderimi bağla', 'Form çiz'],
    ['Deploy et'],
  ])
  expect(t.addedBadge).toEqual({ count: 2, at: 50000 })
  const route = stepBy(after, 'Rota oluştur')
  expect(route.status).toBe('done')
  expect(route.attempts).toBe(1)
  expect(stepDurationMs(route, 99999)).toBe(10000)
  expect(route.id).toBe(stepBy(before, 'Rota oluştur').id)
  expect(stepBy(after, 'Form çiz').status).toBe('active')
  expect(after.agents.find(a => a.agentId === 'a2')?.stepId).toBe(stepBy(after, 'Form çiz').id)
  expect(oldIds.includes(stepBy(after, 'Test yaz').id)).toBe(false)
  expect(new Set(steps(after).map(s => s.id)).size).toBe(steps(after).length)
  expect(t.status).toBe('running')

  // An unmatched old step is dropped and its agent keeps the row without a stepId.
  const dropped = reduce(after, plan(mustPlan(['# L', '## B', '- Rota oluştur', '- Gönderimi bağla'].join('\n')), 60000))
  expect(steps(dropped).map(s => s.title)).toEqual(['Rota oluştur', 'Gönderimi bağla'])
  expect(dropped.agents.find(a => a.agentId === 'a2')?.stepId).toBeUndefined()
  expect(dropped.agents.length).toBe(2)
})

test('merge marks only the new steps with addedInRevision; replace marks none', async () => {
  const before = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 0), report('a1', 'completed', 10000)])
  expect(steps(before).every(s => s.addedInRevision === undefined)).toBe(true)
  const after = reduce(before, plan(REVISED, 50000))
  const marked = steps(after).filter(s => s.addedInRevision !== undefined).map(s => s.title)
  expect(marked).toEqual(['Test yaz', 'Deploy et'])
  expect(steps(after).every(s => s.addedInRevision === undefined || s.addedInRevision === 50000)).toBe(true)
  expect(stepBy(after, 'Rota oluştur').addedInRevision).toBeUndefined()
  // A second merge keeps the earlier mark of a kept step.
  const again = reduce(after, plan(REVISED, 70000))
  expect(stepBy(again, 'Deploy et').addedInRevision).toBe(50000)
  const other = mustPlan(['# Baska', '## X', '- Yeni is'].join('\n'))
  expect(steps(reduce(after, plan(other, 90000))).every(s => s.addedInRevision === undefined)).toBe(true)
})

test('shared-title check is Turkish-normalized', async () => {
  const old = mustPlan(['# Eski', '## A', '- İşlem kaydını güncelle', '- Diğer iş'].join('\n'))
  const next = mustPlan(['# Yeni', '## A', '- işlem kaydını güncelle', '- Başka iş'].join('\n'))
  const state = run([plan(old), spawn('a1', 'işlem kaydını güncelle', 1), report('a1', 'completed', 2)])
  const after = reduce(state, plan(next, 3))
  expect(taskOf(after).title).toBe(taskOf(state).title)
  expect(stepBy(after, 'İşlem kaydını güncelle').status).toBe('done')
})

test('no shared title replaces; a done task is replaced even with shared titles', async () => {
  const running = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 1), report('a1', 'completed', 2)])
  const other = mustPlan(['# Baska', '## X', '- Yeni is'].join('\n'))
  const replaced = reduce(running, plan(other, 9))
  expect(steps(replaced).map(s => s.title)).toEqual(['Yeni is'])
  expect(replaced.agents).toEqual([])
  expect(taskOf(replaced).addedBadge).toBeUndefined()

  const one = mustPlan(['# T', '## A', '- Bir'].join('\n'))
  const finished = run([plan(one), spawn('a1', 'Bir', 1), report('a1', 'completed', 2)])
  expect(taskOf(finished).status).toBe('done')
  const again = reduce(finished, plan(mustPlan(['# T2', '## A', '- Bir', '- Iki'].join('\n')), 5))
  expect(progress(again.task).doneSteps).toBe(0)
  expect(taskOf(again).status).toBe('running')
})

test('revision progress: reorder keeps done count, adding steps sets the badge', async () => {
  const before = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 1), report('a1', 'completed', 2)])
  const reordered = mustPlan(['# L', '## F', '- Gönderimi bağla', '- Form çiz', '## B', '- Oturum ekle', '- Rota oluştur'].join('\n'))
  const re = reduce(before, plan(reordered, 3))
  expect(progress(re.task).doneSteps).toBe(1)
  expect(progress(re.task).totalSteps).toBe(4)
  expect(taskOf(re).addedBadge).toBeUndefined()

  const grown = reduce(re, plan(mustPlan(['# L', '## B', '- Rota oluştur', '- Oturum ekle', '- Yeni bir', '- Yeni iki'].join('\n')), 4))
  expect(progress(grown.task).doneSteps).toBe(1)
  expect(progress(grown.task).totalSteps).toBe(4)
  expect(taskOf(grown).addedBadge).toEqual({ count: 2, at: 4 })
})

test('a revision keeps a dropped done step as done + removedInRevision, no badge', async () => {
  const before = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 1), report('a1', 'completed', 2)])
  const after = reduce(before, plan(mustPlan(['# L', '## B', '- Oturum ekle', '- Form çiz'].join('\n')), 3))
  expect(progress(after.task)).toMatchObject({ doneSteps: 1, totalSteps: 3 })
  expect(taskOf(after).addedBadge).toBeUndefined()
  const kept = stepBy(after, 'Rota oluştur')
  expect(kept.status).toBe('done')
  expect(kept.removedInRevision).toBe(true)
  expect(kept.id).toBe(stepBy(before, 'Rota oluştur').id)
  expect(kept.attempts).toBe(1)
})

test('removed done step is placed after the nearest earlier matched step', async () => {
  const before = run([
    plan(PLAN_A),
    spawn('a1', 'Oturum ekle', 1),
    report('a1', 'completed', 2),
    spawn('a2', 'Form çiz', 3),
    report('a2', 'completed', 4),
    spawn('a3', 'Gönderimi bağla', 5),
    report('a3', 'completed', 6),
  ])
  // Old order: Rota, Oturum(done), Form(done), Gönderim(done). Keep Rota and Gönderim only.
  const after = reduce(before, plan(mustPlan(['# L', '## Z', '- Gönderimi bağla', '- Rota oluştur'].join('\n')), 7))
  expect(steps(after).map(s => s.title)).toEqual(['Gönderimi bağla', 'Rota oluştur', 'Oturum ekle', 'Form çiz'])
  expect(steps(after).map(s => s.removedInRevision === true)).toEqual([false, false, true, true])
})

test('removed done step goes to the start of the first phase when nothing before it matched', async () => {
  const before = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 1), report('a1', 'completed', 2), spawn('a2', 'Oturum ekle', 3), report('a2', 'completed', 4)])
  const after = reduce(before, plan(mustPlan(['# L', '## X', '- Form çiz', '## Y', '- Gönderimi bağla'].join('\n')), 5))
  expect(steps(after).map(s => s.title)).toEqual(['Rota oluştur', 'Oturum ekle', 'Form çiz', 'Gönderimi bağla'])
  expect(taskOf(after).phases[0]?.steps.length).toBe(3)
  expect(progress(after.task)).toMatchObject({ doneSteps: 2, totalSteps: 4 })
})

test('a dropped active step is removed and its agent row loses stepId', async () => {
  const before = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 1), spawn('a2', 'Form çiz', 2)])
  const after = reduce(before, plan(mustPlan(['# L', '## B', '- Rota oluştur', '- Oturum ekle'].join('\n')), 3))
  expect(steps(after).map(s => s.title)).toEqual(['Rota oluştur', 'Oturum ekle'])
  expect(after.agents.find(a => a.agentId === 'a2')?.stepId).toBeUndefined()
  expect(after.agents.find(a => a.agentId === 'a1')?.stepId).toBe(stepBy(after, 'Rota oluştur').id)
})

test('a removedInRevision step is never claimed; a reappearing title clears the flag', async () => {
  const before = run([plan(PLAN_A), spawn('a1', 'Rota oluştur', 1), report('a1', 'completed', 2)])
  const removed = reduce(before, plan(mustPlan(['# L', '## B', '- Oturum ekle', '- Form çiz'].join('\n')), 3))
  const byTitle = reduce(removed, spawn('b1', 'Rota oluştur', 4))
  expect(byTitle.agents.find(a => a.agentId === 'b1')?.stepId).not.toBe(stepBy(removed, 'Rota oluştur').id)
  expect(stepBy(byTitle, 'Rota oluştur').attempts).toBe(1)
  const orderMode = reduce(run([plan(PLAN_A), spawn('a1', 'q', 1), report('a1', 'completed', 2)]), plan(mustPlan(['# L', '## B', '- Oturum ekle'].join('\n')), 3))
  const fallback = reduce(orderMode, spawn('b2', 'zzz', 4))
  expect(stepBy(fallback, 'Oturum ekle').agentId).toBe('b2')
  expect(stepBy(fallback, 'Rota oluştur').agentId).toBe('a1')

  const back = reduce(removed, plan(mustPlan(['# L', '## B', '- Rota oluştur', '- Oturum ekle'].join('\n')), 5))
  const step = stepBy(back, 'Rota oluştur')
  expect(step.removedInRevision).toBeUndefined()
  expect(step.status).toBe('done')
  expect(taskOf(back).addedBadge).toBeUndefined()
})

test('duration is the union of attempt intervals', async () => {
  const mk = (log: { s: number; e?: number }[]): Step => ({
    id: 'x',
    title: 'x',
    status: 'done',
    attemptLog: log.map((l, i) => ({ agentId: `a${i}`, startedAt: l.s, ...(l.e !== undefined ? { endedAt: l.e } : {}), status: 'completed' as const })),
  })
  expect(stepDurationMs(mk([{ s: 0, e: 10000 }, { s: 5000, e: 20000 }]), 99999)).toBe(20000)
  expect(stepDurationMs(mk([{ s: 0, e: 10000 }, { s: 15000, e: 20000 }]), 99999)).toBe(15000)
  expect(stepDurationMs(mk([{ s: 0, e: 10000 }, { s: 5000 }]), 12000)).toBe(12000)
  expect(stepDurationMs(mk([]), 5)).toBe(0)
})

function liveState(): CoreState {
  return run([
    { type: 'plan', plan: PLAN_A, at: 1 },
    { type: 'spawn', agentId: 'a1', description: 'Rota oluştur', subagentType: 'x', at: 2 },
    { type: 'tool', agentId: 'a1', label: 'Read x', at: 3 },
    { type: 'tool', label: 'Bash ls', at: 4 },
  ])
}

test('resumed restore: agent not alive is stopped, step pending, yourTurn, tool info cleared', () => {
  const restored = reduce(liveState(), { type: 'restore', at: 10, alive: [], resumed: true })

  const first = steps(restored)[0]
  expect(first?.status).toBe('pending')
  expect(first?.attempts).toBe(1)
  expect(first?.attemptLog?.[0]).toMatchObject({ status: 'stopped', endedAt: 10 })
  expect(restored.agents[0]).toMatchObject({ status: 'stopped', endedAt: 10 })
  expect(restored.agents[0]?.currentTool).toBeUndefined()
  expect(restored.activity).toBeNull()
  expect(taskOf(restored).status).toBe('yourTurn')
  const again = reduce(restored, { type: 'spawn', agentId: 'a2', description: 'Rota oluştur', subagentType: 'x', at: 11 })
  expect(steps(again)[0]?.status).toBe('active')
})

test('hot reload with the agent alive keeps it running; a later report completes the step', () => {
  const live = liveState()
  const restored = reduce(live, { type: 'restore', at: 10, alive: ['a1'], resumed: false })

  expect(restored.agents[0]).toMatchObject({ status: 'running', currentTool: 'Read x' })
  expect(steps(restored)[0]?.status).toBe('active')
  expect(taskOf(restored).turnEnd).toBeUndefined()
  expect(taskOf(restored).status).toBe(taskOf(live).status)
  expect(restored.activity).toBe('Bash ls')
  const done = reduce(restored, { type: 'report', agentId: 'a1', status: 'completed', at: 11 })
  expect(steps(done)[0]?.status).toBe('done')
})

test('hot reload with an agent no longer alive stops it, step pending, no yourTurn', () => {
  const restored = reduce(liveState(), { type: 'restore', at: 10, alive: [], resumed: false })

  expect(restored.agents[0]).toMatchObject({ status: 'stopped' })
  expect(steps(restored)[0]?.status).toBe('pending')
  expect(taskOf(restored).turnEnd).toBeUndefined()
  expect(taskOf(restored).status).not.toBe('yourTurn')
})

// Layer 2: the model's own steps (no subagent needed).
const step = (action: Extract<CoreEvent, { type: 'modelStep' }>['action'], at: number): CoreEvent => ({ type: 'modelStep', action, at })

test('layer 2: start activates the first step; next marks it done and activates the following one', async () => {
  let state = run([plan(PLAN_A), step({ kind: 'start' }, 5)])
  expect(stepBy(state, 'Rota oluştur').status).toBe('active')
  expect(stepBy(state, 'Rota oluştur').attemptLog?.[0]?.agentId).toBe('main')
  // start again changes nothing: a step is already active.
  expect(steps(run([step({ kind: 'start' }, 6)], state)).filter(s => s.status === 'active')).toHaveLength(1)
  state = run([step({ kind: 'next' }, 20)], state)
  expect(stepBy(state, 'Rota oluştur').status).toBe('done')
  expect(stepBy(state, 'Rota oluştur').attemptLog?.[0]).toMatchObject({ status: 'completed', endedAt: 20 })
  expect(stepBy(state, 'Oturum ekle').status).toBe('active')
  expect(stepDurationMs(stepBy(state, 'Rota oluştur'), 99)).toBe(15)
  expect(progress(state.task).doneSteps).toBe(1)
  state = run([step({ kind: 'next' }, 30), step({ kind: 'next' }, 40), step({ kind: 'next' }, 50)], state)
  expect(taskOf(state).status).toBe('done')
  expect(taskOf(state).endedAt).toBe(50)
})

test('layer 2: failed errors the step and the task; a later active retries it (attempts count)', async () => {
  let state = run([plan(PLAN_A), step({ kind: 'start' }, 5), step({ kind: 'set', step: 'Rota oluştur', status: 'failed' }, 10)])
  expect(stepBy(state, 'Rota oluştur').status).toBe('error')
  expect(taskOf(state).status).toBe('error')
  expect(stepBy(state, 'Rota oluştur').attemptLog?.[0]?.status).toBe('failed')
  state = run([step({ kind: 'set', step: 1, status: 'active' }, 20)], state)
  expect(stepBy(state, 'Rota oluştur').status).toBe('active')
  expect(stepBy(state, 'Rota oluştur').attempts).toBe(2)
  expect(taskOf(state).status).toBe('running')
  // next after a failed step retries it first (open steps, in plan order).
  state = run([step({ kind: 'set', step: 1, status: 'failed' }, 25), step({ kind: 'next' }, 30)], state)
  expect(stepBy(state, 'Rota oluştur').attempts).toBe(3)
  expect(stepBy(state, 'Rota oluştur').status).toBe('active')
})

test('layer 2: set by title and index; done on a pending step; finish ends the task', async () => {
  let state = run([plan(PLAN_A), step({ kind: 'set', step: 'form ciz', status: 'done' }, 10), step({ kind: 'set', step: '2', status: 'active' }, 11)])
  expect(stepBy(state, 'Form çiz').status).toBe('done')
  expect(stepBy(state, 'Oturum ekle').status).toBe('active')
  expect(taskOf(state).status).toBe('running')
  state = run([step({ kind: 'finish' }, 30)], state)
  expect(taskOf(state).status).toBe('done')
  expect(steps(state).every(s => s.status === 'done')).toBe(true)
})

test('layer 2: invalid actions leave the task alone', async () => {
  const state = run([plan(PLAN_A)])
  expect(reduce(state, step({ kind: 'set', step: 'yok', status: 'done' }, 5)).task).toEqual(state.task)
  expect(reduce(initialState(), step({ kind: 'next' }, 5)).task).toBeNull()
  const finished = run([step({ kind: 'finish' }, 8)], state)
  expect(reduce(finished, step({ kind: 'set', step: 1, status: 'failed' }, 9)).task).toEqual(finished.task)
})

test('layer 2: a hot reload keeps the running main-session step active; a resume gives it back', async () => {
  const live = run([plan(PLAN_A), step({ kind: 'start' }, 5)])
  const reloaded = reduce(live, { type: 'restore', at: 50, alive: [], resumed: false })
  expect(stepBy(reloaded, 'Rota oluştur').status).toBe('active')
  const resumed = reduce(live, { type: 'restore', at: 50, alive: [], resumed: true })
  expect(stepBy(resumed, 'Rota oluştur').status).toBe('pending')
})

test('layer 2: subagent matching still works beside main-session steps', async () => {
  let state = run([plan(PLAN_A), step({ kind: 'start' }, 5), spawn('a1', 'Form çiz', 10)])
  expect(stepBy(state, 'Rota oluştur').status).toBe('active')
  expect(stepBy(state, 'Form çiz').status).toBe('active')
  state = run([report('a1', 'completed', 20), step({ kind: 'next' }, 25)], state)
  expect(stepBy(state, 'Form çiz').status).toBe('done')
  expect(stepBy(state, 'Rota oluştur').status).toBe('done')
})

test('layer 2 create: replaces none or a done task, merges on a shared title, refuses otherwise', async () => {
  const mp = (p: ParsedPlan, at: number): CoreEvent => ({ type: 'modelPlan', plan: p, at })
  const other = mustPlan(['# Başka', '', '## X', '- Tamamen yeni'].join('\n'))
  expect(taskOf(run([mp(PLAN_A, 1)])).title).toBe('Login ekle')
  const live = run([plan(PLAN_A), step({ kind: 'start' }, 5)])
  expect(checkModelPlan(live.task, other)).toBe('error: a bar is already tracked (0/4); use {next:true} or {step, status}')
  expect(run([mp(other, 9)], live).task).toEqual(live.task)
  const shared = mustPlan(['# Login ekle', '', '## B', '- Rota oluştur', '- Yeni adım'].join('\n'))
  const merged = run([mp(shared, 9)], live)
  expect(taskOf(merged).id).toBe(taskOf(live).id)
  expect(stepBy(merged, 'Rota oluştur').status).toBe('active')
  expect(steps(merged).map(s => s.title)).toContain('Yeni adım')
  const done = run([step({ kind: 'finish' }, 20)], live)
  expect(taskOf(run([mp(other, 30)], done)).title).toBe('Başka')
})

// Race: the spawn hook awaits the tool before dispatching, so a report can be reduced first.
test('report before spawn: completed ends the step done', async () => {
  const early = run([plan(PLAN_A), report('a1', 'completed', 15)])
  expect(early.agents).toHaveLength(0)
  expect(early.earlyReports).toEqual([{ agentId: 'a1', status: 'completed', at: 15 }])

  const state = reduce(early, spawn('a1', 'Form çiz', 10))
  expect(state.agents[0]?.status).toBe('completed')
  expect(state.agents[0]?.endedAt).toBe(15)
  expect(stepBy(state, 'Form çiz').status).toBe('done')
  expect(stepBy(state, 'Form çiz').endedAt).toBe(15)
  expect(stepBy(state, 'Form çiz').attemptLog?.[0]?.status).toBe('completed')
  expect(state.earlyReports).toBeUndefined()
})

test('report before spawn: failed and stopped error the step', async () => {
  for (const status of ['failed', 'stopped'] as const) {
    const state = run([plan(PLAN_A), report('a1', status, 15), spawn('a1', 'Form çiz', 10)])
    expect(state.agents[0]?.status).toBe(status)
    expect(stepBy(state, 'Form çiz').status).toBe('error')
    expect(stepBy(state, 'Form çiz').attemptLog?.[0]?.status).toBe(status)
  }
})

test('report before spawn: helper agent without a step ends completed', async () => {
  const state = run([report('h1', 'completed', 15), spawn('h1', 'unrelated helper', 10)])
  expect(state.agents).toHaveLength(1)
  expect(state.agents[0]?.status).toBe('completed')
  expect(state.agents[0]?.endedAt).toBe(15)
  expect(state.earlyReports).toBeUndefined()
})

test('report before spawn: only the matching early report is consumed, the list is capped', async () => {
  const state = run([report('a', 'completed', 1), report('b', 'failed', 2), spawn('a', 'x', 3)])
  expect(state.earlyReports).toEqual([{ agentId: 'b', status: 'failed', at: 2 }])

  const many = run(Array.from({ length: 25 }, (_, i) => report(`r${i}`, 'completed', i)))
  expect(many.earlyReports).toHaveLength(20)
  expect(many.earlyReports?.[0]?.agentId).toBe('r5')
})

test('normal order is unchanged and leaves no early reports', async () => {
  const state = run([plan(PLAN_A), spawn('a1', 'Form çiz', 10), report('a1', 'completed', 20)])
  expect(stepBy(state, 'Form çiz').status).toBe('done')
  expect(state.agents[0]?.status).toBe('completed')
  expect(state.earlyReports).toBeUndefined()
})
