import { expect, test } from 'claude-code/testing'

import type { Step, StepStatus, Task, TaskStatus } from '../types'
import { barSvg, layoutSegments, statusDotSvg } from './barSvg'
import type { BarOptions } from './barSvg'

const OPTS: BarOptions = { width: 300, theme: 'auto', shimmer: true, now: 100_000 }

function step(id: string, status: StepStatus, extra: Partial<Step> = {}): Step {
  return { id, title: id, status, ...extra }
}

function task(status: TaskStatus, phases: Step[][]): Task {
  return {
    id: 't1',
    title: 'Login ekle',
    status,
    startedAt: 0,
    phases: phases.map((steps, i) => ({ title: `Aşama ${i + 1}`, steps })),
  }
}

const RUNNING = task('running', [
  [step('a', 'done'), step('b', 'done')],
  [step('c', 'done'), step('d', 'active'), step('e', 'pending'), step('f', 'pending')],
  [step('g', 'pending'), step('h', 'pending')],
])

function attr(tag: string, name: string): number {
  const match = new RegExp(`${name}="([\\d.]+)"`).exec(tag)
  if (match === null || match[1] === undefined) throw new Error(`no ${name} in ${tag}`)

  return Number(match[1])
}

/** Equal within rounding of the 2-decimal output. */
function near(actual: number, expected: number): void {
  expect(Math.abs(actual - expected) < 0.02).toBe(true)
}

function rects(svg: string, cls: string): string[] {
  return svg.match(new RegExp(`<rect class="${cls}"[^>]*>`, 'g')) ?? []
}

test('segment widths follow step counts with 2 px gaps', () => {
  const svg = barSvg(RUNNING, OPTS)
  const tracks = rects(svg, 't')
  expect(tracks.length).toBe(3)
  const widths = tracks.map(tag => attr(tag, 'width'))
  const xs = tracks.map(tag => attr(tag, 'x'))
  near(widths[0] ?? -1, ((300 - 4) * 2) / 8)
  near(widths[1] ?? -1, ((300 - 4) * 4) / 8)
  near(widths[2] ?? -1, ((300 - 4) * 2) / 8)
  near((xs[1] ?? 0) - ((xs[0] ?? 0) + (widths[0] ?? 0)), 2)
  near((xs[2] ?? 0) - ((xs[1] ?? 0) + (widths[1] ?? 0)), 2)
  const last = layoutSegments(RUNNING, 300).at(-1)
  near((last?.x ?? 0) + (last?.width ?? 0), 300)
})

test('fill is done over total, removed-in-revision done steps included', () => {
  const revised = task('running', [
    [step('a', 'done'), step('x', 'done', { removedInRevision: true })],
    [step('c', 'active'), step('d', 'pending')],
  ])
  const svg = barSvg(revised, OPTS)
  const total = layoutSegments(revised, 300).reduce((sum, s) => sum + s.width, 0)
  const filled = rects(svg, 'f').reduce((sum, tag) => sum + attr(tag, 'width'), 0)
  near(filled / total, 2 / 4)
  expect(svg).toContain('<title>x · revizyonda çıkarıldı</title>')
  expect(svg).toContain('opacity=".45"')
})

test('shimmer only while running or stalled, only on the active segment', () => {
  const svg = barSvg(RUNNING, OPTS)
  expect(svg.match(/class="sh"/g)?.length).toBe(1)
  const seg = layoutSegments(RUNNING, 300)[1]
  expect(svg).toContain(`<clipPath id="pbc"><rect x="${Math.round((seg?.x ?? 0) * 100) / 100}"`)
  expect(barSvg(RUNNING, { ...OPTS, shimmer: false })).not.toContain('class="sh"')
  for (const status of ['awaitingInput', 'yourTurn', 'paused', 'error', 'done'] as const) {
    expect(barSvg({ ...RUNNING, status }, OPTS)).not.toContain('class="sh"')
  }
  expect(barSvg({ ...RUNNING, status: 'stalled' }, OPTS)).toContain('class="sh"')
})

test('static states have no pulse', () => {
  for (const status of ['yourTurn', 'paused', 'done'] as const) {
    expect(barSvg({ ...RUNNING, status }, OPTS)).not.toMatch(/class="[^"]*\bpu\b/)
  }
  expect(barSvg({ ...RUNNING, status: 'awaitingInput' }, OPTS)).toMatch(/class="a am pu"/)
})

test('reduced motion turns shimmer and pulses off', () => {
  expect(barSvg(RUNNING, OPTS)).toContain('@media (prefers-reduced-motion:reduce){.pb .pu,.pb .sh{animation:none}')
})

test('text is escaped and control characters stripped', () => {
  const hostile = task('running', [[step('a', 'active', { title: '<script>"x"&\u0007y' })]])
  const svg = barSvg({ ...hostile, phases: [{ title: '</title><b>', steps: hostile.phases[0]?.steps ?? [] }] }, OPTS)
  expect(svg).not.toContain('<script>')
  expect(svg).not.toContain('<b>')
  expect(svg).not.toMatch(/[\u0000-\u001f]/)
  expect(svg).toContain('&lt;script&gt;&quot;x&quot;&amp; y')
})

test('hover shows duration and retry count', () => {
  const retried = task('running', [
    [step('a', 'done', { attempts: 2, attemptLog: [{ agentId: '1', startedAt: 0, endedAt: 12_000, status: 'failed' }, { agentId: '2', startedAt: 20_000, endedAt: 72_000, status: 'completed' }] }), step('b', 'active')],
  ])
  expect(barSvg(retried, OPTS)).toContain('<title>a · 1 dk 4 sn · ↻2</title>')
})

test('noPlan strip has the same outer box as the bar', () => {
  const strip = barSvg(task('noPlan', []), OPTS)
  const bar = barSvg(RUNNING, OPTS)
  const box = (svg: string): string[] => [/ width="([^"]+)"/, / height="([^"]+)"/, /viewBox="([^"]+)"/].map(re => re.exec(svg)?.[1] ?? '')
  expect(box(strip)).toEqual(box(bar))
  expect(strip).not.toContain('class="sh"')
})

test('theme: auto carries a dark override, fixed themes do not', () => {
  expect(barSvg(RUNNING, OPTS)).toContain('prefers-color-scheme:dark')
  expect(barSvg(RUNNING, { ...OPTS, theme: 'light' })).not.toContain('prefers-color-scheme')
  expect(barSvg(RUNNING, { ...OPTS, theme: 'dark' })).toContain('--ac:#5B9DFF')
})

test('each segment fills from its left by its own done share, out-of-order dots stay visible', () => {
  const parallel = task('running', [[step('a', 'pending'), step('b', 'done'), step('c', 'done'), step('d', 'pending')]])
  const svg = barSvg(parallel, OPTS)
  const fills = rects(svg, 'f')
  expect(fills.length).toBe(1)
  near(attr(fills[0] ?? '', 'x'), 0)
  near(attr(fills[0] ?? '', 'width'), 150)
  // dot b (slot 1 of 4, centre 56.25) lies inside the fill; dot c (centre 168.75) lies beyond it
  expect(svg.match(/class="d"/g)?.length).toBe(1)
  expect(svg.match(/class="dx"/g)?.length).toBe(1)
})

test('status dot uses the bar palette', () => {
  expect(statusDotSvg({ ...RUNNING, status: 'done' }, { theme: 'light' })).toContain('--gn:#1F9D55')
  expect(statusDotSvg({ ...RUNNING, status: 'awaitingInput' }, { theme: 'dark' })).toContain('class="dm pu"')
  expect(statusDotSvg({ ...RUNNING, status: 'error' }, { theme: 'auto' })).toContain('class="er"')
})
