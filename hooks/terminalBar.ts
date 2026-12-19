import type { Task } from '../types'
import { segmentTones } from './barSvg'
import type { SegmentTone } from './barSvg'

// Pure drawing of the step bar for the terminal: styled runs of one '━' per step (a space between phases),
// colours as theme keys (never hex), so the bar follows the person's theme. Done steps are green (the done check's success key),
// pending ones a faint gray, the active one the accent, waiting amber, failed red, a finished task all green.

/** The theme keys the bar uses. All are `ThemeKey`s of claude-code. */
export type BarColor = 'permission' | 'warning' | 'error' | 'success' | 'inactive'

export type Segment = {
  text: string
  color?: BarColor
  dim?: boolean
}

export const STEP = '━'
/** Shortest span of the bar in cells (capped by the width): a short plan stretches to this. Not the row's MIN_BAR_CELLS (its minimum box). */
export const MIN_BAR_SPAN_CELLS = 12
/** The active step's pulse: dim for the second half of this many frames (10 frames a second: 1.4 s). */
export const PULSE_FRAMES = 14

type Cell = { char: string; color?: BarColor; dim?: boolean }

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


const TONE_STYLE: Record<SegmentTone, Pick<Cell, 'color' | 'dim'>> = {
  done: { color: 'success' },
  pending: { color: 'inactive', dim: true },
  active: { color: 'permission' },
  waiting: { color: 'warning' },
  error: { color: 'error' },
  finished: { color: 'success' },
}

function merge(cells: Cell[]): Segment[] {
  const runs: Segment[] = []
  let last: Cell | null = null
  for (const cell of cells) {
    const prev = runs[runs.length - 1]
    if (prev !== undefined && last !== null && last.color === cell.color && last.dim === cell.dim) {
      prev.text += cell.char
    } else {
      const run: Segment = { text: cell.char }
      if (cell.color !== undefined) run.color = cell.color
      if (cell.dim === true) run.dim = true
      runs.push(run)
    }
    last = cell
  }

  return runs
}

/** One cell for several steps (a bar too narrow for one cell each): the most telling tone wins. */
function groupTone(tones: SegmentTone[]): SegmentTone {
  for (const tone of ['error', 'waiting', 'active'] as const) if (tones.includes(tone)) return tone
  if (tones.every(tone => tone === tones[0])) return tones[0] ?? 'pending'

  return 'pending'
}

/** Whether the pulse is in its dim half at `frame`. */
function pulseDim(frame: number): boolean {
  return ((Math.floor(frame) % PULSE_FRAMES) + PULSE_FRAMES) % PULSE_FRAMES >= PULSE_FRAMES / 2
}

/**
 * The bar as styled runs, at most `opts.width` cells wide: one `━` per step and a blank cell between phases. A plan
 * with more steps than fit shares the cells between the phases in proportion (a cell then stands for several
 * steps). No plan: a flat strip of `━`, as long as a short plan's bar (`MIN_BAR_SPAN_CELLS`, at most the width). `opts.frame` (only given while the task runs and the
 * shimmer is on) dims the active step in the second half of a 1.4 s pulse; the glyph count never changes.
 */
export function terminalBar(task: Task, opts: { width: number; frame?: number; live?: boolean }): Segment[] {
  const width = Math.max(Math.floor(opts.width), 1)
  const phases = task.status === 'noPlan' ? [] : task.phases.filter(phase => phase.steps.length > 0)
  if (phases.length === 0) {
    // Running work: the active tone (blue), dimmed in the second half of the pulse; idle: the faint gray strip.
    const style = opts.live === true ? { ...TONE_STYLE.active, ...(opts.frame !== undefined && pulseDim(opts.frame) ? { dim: true } : {}) } : TONE_STYLE.pending

    return merge(Array.from({ length: Math.min(width, MIN_BAR_SPAN_CELLS) }, () => ({ char: STEP, ...style })))
  }

  const tones = segmentTones(task)
  const total = phases.reduce((sum, phase) => sum + phase.steps.length, 0)
  const fits = total + phases.length - 1 <= width
  const widths = fits
    ? phases.map(phase => phase.steps.length)
    : allocateCells(
        phases.map(phase => phase.steps.length),
        width - (phases.length - 1),
      )
  const pulse = opts.frame !== undefined && (task.status === 'running' || task.status === 'stalled') && pulseDim(opts.frame)
  const cells: Cell[] = []
  // A short plan (one cell per step would leave the bar under MIN_BAR_SPAN_CELLS): stretch every step to 2+ cells,
  // one blank between steps, two between phases. Skipped when the width cannot hold 2 cells per step plus the gaps.
  const target = Math.min(MIN_BAR_SPAN_CELLS, width)
  if (fits && total + phases.length - 1 < target) {
    const budget = target - ((total - phases.length) + 2 * (phases.length - 1))
    if (budget >= 2 * total) {
      let index = 0
      phases.forEach((phase, p) => {
        if (p > 0) cells.push({ char: ' ' }, { char: ' ' })
        phase.steps.forEach((s, j) => {
          if (j > 0) cells.push({ char: ' ' })
          const cellsHere = Math.floor(((index + 1) * budget) / total) - Math.floor((index * budget) / total)
          const tone = tones.get(s.id) ?? 'pending'
          for (let c = 0; c < cellsHere; c += 1) cells.push({ char: STEP, ...TONE_STYLE[tone], ...(pulse && tone === 'active' ? { dim: true } : {}) })
          index += 1
        })
      })

      return merge(cells)
    }
  }
  phases.forEach((phase, p) => {
    if (p > 0) cells.push({ char: ' ' })
    const w = widths[p] ?? 1
    const count = phase.steps.length
    for (let c = 0; c < w; c += 1) {
      const from = Math.floor((c * count) / w)
      const to = Math.max(Math.floor(((c + 1) * count) / w), from + 1)
      const tone = groupTone(phase.steps.slice(from, to).map(step => tones.get(step.id) ?? 'pending'))
      const style = TONE_STYLE[tone]
      cells.push({ char: STEP, ...style, ...(pulse && tone === 'active' ? { dim: true } : {}) })
    }
  })

  return merge(cells)
}

/** Cells the runs take. */
export function segmentsWidth(segments: Segment[]): number {
  return segments.reduce((sum, segment) => sum + segment.text.length, 0)
}
