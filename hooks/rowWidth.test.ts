import { expect, test } from 'claude-code/testing'

import type { Step, Task, TaskStatus } from '../types'
import { rowLabel, rowLayout, rowParts } from './rowText'
import { terminalLayout } from './terminalRow'

const STATUSES: TaskStatus[] = ['running', 'yourTurn', 'awaitingInput', 'error', 'paused', 'done', 'noPlan']
const step = (id: string, status: Step['status']): Step => ({ id, title: `Adım ${id}`, status })

function sample(status: TaskStatus): Task {
  const done = status === 'done'
  const steps = [step('a', 'done'), step('b', done ? 'done' : status === 'running' || status === 'awaitingInput' ? 'active' : status === 'error' ? 'error' : 'pending')]

  return { id: 't', title: 'Login ekle ve oturum aç', status, startedAt: 0, phases: status === 'noPlan' ? [] : [{ title: 'P', steps }] }
}

test('terminal bar width is the same in all seven states for a fixed width', () => {
  for (const columns of [60, 100, 140]) {
    const widths = STATUSES.map(status => {
      const task = sample(status)
      const parts = rowParts(task, [], 'Edit a.ts')

      void parts

      return terminalLayout(task, columns, 'Login ekle ve oturum…').barWidth
    })
    expect(new Set(widths).size).toBe(1)
    expect(widths[0]).toBeGreaterThanOrEqual(10)
    expect(widths[0]).toBeLessThanOrEqual(30)
  }
})

test('desktop bar width is the same in all seven states for a fixed width', () => {
  for (const rowWidth of [420, 720, 960]) {
    const widths = STATUSES.map(status => {
      const task = sample(status)
      const parts = rowParts(task, [], 'Edit a.ts')

      return rowLayout(task, parts, 1000, rowWidth, 'Login ekle ve oturum…').barWidth
    })
    expect(new Set(widths).size).toBe(1)
    expect(widths[0]).toBeGreaterThanOrEqual(120)
    expect(widths[0]).toBeLessThanOrEqual(260)
  }
})

test('status text per state: the word never cut, only the step title may be', () => {
  const running = rowParts(sample('running'), [], null)
  expect(running).toEqual({ fixed: '', title: 'Adım b', agents: '' })
  expect(rowParts(sample('yourTurn'), [], null)).toEqual({ fixed: 'Sıra sende ·', title: 'Adım b', agents: '' })
  expect(rowParts(sample('awaitingInput'), [], null).fixed).toBe('Girdi bekliyor')
  expect(rowParts(sample('error'), [], null)).toEqual({ fixed: 'Hata ·', title: 'Adım b', agents: '' })
  expect(rowParts(sample('paused'), [], null).fixed).toBe('Durduruldu')
  expect(rowParts(sample('done'), [], null)).toEqual({ fixed: '', title: '', agents: '' })
  expect(rowLabel(sample('done'), [], null)).toBe('Aşama 1/1 · 2/2 adım bitti · Bitti')
  expect(rowParts(sample('noPlan'), [], 'Edit a.ts')).toEqual({ fixed: '', title: 'Edit a.ts', agents: '' })
  const stalled = sample('stalled')
  const open = stalled.phases[0]?.steps[1]
  if (open !== undefined) open.status = 'active'
  expect(rowParts(stalled, [], null)).toEqual({ fixed: 'bekliyor ·', title: 'Adım b', agents: '' })
  for (const status of STATUSES) expect(rowParts(sample(status), [], null).fixed + rowParts(sample(status), [], null).title).not.toContain('Aşama')
})

test('one line vs two lines depends on the width only: identical across all seven states', () => {
  for (const columns of [60, 100, 140, 200]) {
    const wides = STATUSES.map(status => terminalLayout(sample(status), columns, 'Login ekle ve oturum…').wide)
    expect(new Set(wides).size).toBe(1)
  }
  for (const rowWidth of [420, 720, 960, 1400]) {
    const wides = STATUSES.map(status => {
      const task = sample(status)

      return rowLayout(task, rowParts(task, [], 'Edit a.ts'), 1000, rowWidth, 'Login ekle ve oturum…').wide
    })
    expect(new Set(wides).size).toBe(1)
  }
  // With the counter gone, the usual widths are one line.
  for (const status of STATUSES) {
    expect(terminalLayout(sample(status), 100, 'Login ekle ve oturum…').wide).toBe(true)
    const task = sample(status)
    expect(rowLayout(task, rowParts(task, [], 'Edit a.ts'), 1000, 770, 'Login ekle ve oturum…').wide).toBe(true)
  }
  expect(terminalLayout(sample('done'), 60, 'Login ekle ve oturum…').wide).toBe(false)
})
