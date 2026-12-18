import type { Task } from '../types'
import { activeStep, nextOpenStep } from './engine'

// Pure drawing of the phased bar for the terminal: styled runs of block characters, colours as
// theme keys (never hex), so the bar follows the person's theme. One capsule per phase, width
// proportional to its step count (at least one cell per step), one blank cell between capsules.

/** The theme keys the bar uses. All are `ThemeKey`s of claude-code. */
export type BarColor = 'permission' | 'warning' | 'error' | 'success' | 'inactive'

export type Segment = {
  text: string
  color?: BarColor
  dim?: boolean
  /** The shimmer cell: drawn brighter (bold). */
  bright?: boolean
}

export const FILLED = '█'
export const EMPTY = '░'
export const ACTIVE = '▓'
export const SWEEP = '▒'

type Cell = { char: string; color?: BarColor; dim?: boolean; bright?: boolean }

/** Cells per phase: proportional to `counts`, summing to `room` (every phase keeps at least one cell). */
export function allocateCells(counts: number[], room: number): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0)
  if (counts.length === 0 || total === 0) return []
  if (room <= counts.length) return counts.map(() => 1)
  const ideal = counts.map(count => (room * count) / total)
  const widths = ideal.map(value => Math.max(1, Math.floor(value)))
  let diff = room - widths.reduce((sum, w) => sum + w, 0)
  const byRemainder = ideal.map((value, i) => ({ i, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.i - b.i)
  for (let k = 0; diff > 0; k += 1, diff -= 1) {
    const slot = byRemainder[k % byRemainder.length]
    if (slot !== undefined) widths[slot.i] = (widths[slot.i] ?? 1) + 1
  }
  while (diff < 0) {
    let widest = 0
    widths.forEach((w, i) => {
      if (w > (widths[widest] ?? 0)) widest = i
    })
    if ((widths[widest] ?? 1) <= 1) break
    widths[widest] = (widths[widest] ?? 1) - 1
    diff += 1
  }

  return widths
}

/** Filled cells of a capsule `width` wide with `done` of `count` steps done: never 0 for some done, never full for some open. */
export function filledCells(width: number, done: number, count: number): number {
  if (done <= 0) return 0
  if (done >= count) return width
  if (width <= 1) return done * 2 >= count ? width : 0

  return Math.min(Math.max(Math.round((width * done) / count), 1), width - 1)
}

function merge(cells: Cell[]): Segment[] {
  const runs: Segment[] = []
  let last: Cell | null = null
  for (const cell of cells) {
    const prev = runs[runs.length - 1]
    if (prev !== undefined && last !== null && last.color === cell.color && last.dim === cell.dim && last.bright === cell.bright) {
      prev.text += cell.char
    } else {
      const run: Segment = { text: cell.char }
      if (cell.color !== undefined) run.color = cell.color
      if (cell.dim === true) run.dim = true
      if (cell.bright === true) run.bright = true
      runs.push(run)
    }
    last = cell
  }

  return runs
}

/**
 * The bar as styled runs, `opts.width` cells wide (with fewer cells than phases plus steps the
 * minimum wins). No plan: a thin strip of `░` of the same width.
 */
/** Cells of a capsule per frame step; the sweep leaves this many empty cells before it comes round again. */
export const SWEEP_PAUSE = 3

/**
 * Position (0-based, from the capsule's left) of the shimmer cell at `frame`, or null while it is in its
 * pause. It moves one cell per frame from the right end to the left: leftward, like the desktop shimmer.
 */
export function sweepCell(width: number, frame: number): number | null {
  if (width <= 0) return null
  const step = ((Math.floor(frame) % (width + SWEEP_PAUSE)) + width + SWEEP_PAUSE) % (width + SWEEP_PAUSE)
  const at = width - 1 - step

  return at >= 0 ? at : null
}

/**
 * `opts.frame` (only given while the task runs and the shimmer is on) makes one cell of the active phase's
 * capsule brighter; the glyph count, so the width, never changes. Left out: the bar is still.
 */
export function terminalBar(task: Task, opts: { width: number; frame?: number }): Segment[] {
  const width = Math.max(Math.floor(opts.width), 1)
  const phases = task.status === 'noPlan' ? [] : task.phases.filter(phase => phase.steps.length > 0)
  if (phases.length === 0) return merge(Array.from({ length: width }, () => ({ char: EMPTY, color: 'inactive' as const })))

  const paused = task.status === 'paused'
  const finished = task.status === 'done'
  const awaiting = task.status === 'awaitingInput'
  const stalled = task.status === 'stalled'
  const marked = task.status === 'yourTurn' ? nextOpenStep(task) : paused ? (activeStep(task) ?? nextOpenStep(task)) : activeStep(task)
  const fillColor: BarColor = finished ? 'success' : 'permission'
  const markColor: BarColor = awaiting || stalled ? 'warning' : finished ? 'success' : 'permission'
  const widths = allocateCells(
    phases.map(phase => phase.steps.length),
    width - (phases.length - 1),
  )

  const live = task.status === 'running' || task.status === 'stalled'
  const markedFlat = activeStep(task)
  const cells: Cell[] = []
  phases.forEach((phase, p) => {
    if (p > 0) cells.push({ char: ' ' })
    const w = widths[p] ?? 1
    const count = phase.steps.length
    const done = phase.steps.filter(step => step.status === 'done').length
    const failed = phase.steps.some(step => step.status === 'error')
    const filled = finished ? w : filledCells(w, done, count)
    const style = (color: BarColor): Pick<Cell, 'color' | 'dim'> => {
      if (paused) return { dim: true }
      if (failed) return { color: 'error' }

      return { color }
    }
    const row: Cell[] = Array.from({ length: w }, (_, c) =>
      c < filled ? { char: FILLED, ...style(fillColor) } : { char: EMPTY, ...style('inactive') },
    )
    phase.steps.forEach((step, j) => {
      const isMark = marked !== null && step.id === marked.id && step.status !== 'done'
      const isError = step.status === 'error'
      if (!isMark && !isError) return
      const at = Math.min(Math.floor(((j + 0.5) * w) / count), w - 1)
      row[at] = { char: ACTIVE, ...style(isError ? 'error' : markColor) }
    })
    if (opts.frame !== undefined && live && markedFlat !== null && phase.steps.some(step => step.id === markedFlat.id)) {
      const at = sweepCell(w, opts.frame)
      const cell = at === null ? undefined : row[at]
      if (at !== null && cell !== undefined) {
        // An empty cell turns denser and takes the accent; a filled one is drawn bold. The glyph count is unchanged.
        const empty = cell.char === EMPTY
        row[at] = { ...cell, char: empty ? SWEEP : cell.char, ...(empty && cell.color !== 'error' ? { color: 'permission' as const } : {}), bright: true }
      }
    }
    cells.push(...row)
  })

  return merge(cells)
}

/** Cells the runs take. */
export function segmentsWidth(segments: Segment[]): number {
  return segments.reduce((sum, segment) => sum + segment.text.length, 0)
}
