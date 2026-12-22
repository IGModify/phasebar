import type { Step, Task } from '../types'
import { nextOpenStep, stepDurationMs } from './engine'
import { escapeXml, formatDuration } from './format'
import { MESSAGES } from './i18n'
import type { Lang } from './i18n'

// Pure drawing of the step bar as one SVG document (no scripts; one CSS motion on running work and <title> only).
// One flat segment per step: 3 px tall, 2 px between steps of a phase, 6 px between phases. Colour only says state.

export type BarTheme = 'light' | 'dark' | 'auto'

export type BarOptions = {
  /** X */
  width: number
  /** 'auto' emits the light palette plus a `prefers-color-scheme: dark` override. */
  theme: BarTheme
  /** A short piece gliding along the active segment while the task runs (a narrow segment pulses instead); off draws it still. */
  shimmer: boolean
  /** The time the bar is drawn at (step durations in the tooltips). */
  now: number
  /** Scopes CSS classes, keyframes and ids; set it when several bars share one HTML document. */
  idPrefix?: string
  /** Root-level tooltip (the counter): shown over the bar outside a step. */
  title?: string
  /** Language of the step tooltips; English when left out. */
  lang?: Lang
  /** The no-plan strip stands for running work: it draws in the accent blue (and pulses with the shimmer); otherwise neutral gray. */
  live?: boolean
}

/** The step bar's box height in px: taller than the 3 px track so the pointer finds a segment's tooltip without aiming (the track stays centred, the extra is invisible). */
export const BAR_HEIGHT = 20
/** px each segment's invisible hover target reaches past its edges, over the gaps, so no dead strip lies between segments. */
const HIT_REACH = 3
/** Cells of inset on each side of every desktop row of the band (8 px a cell: 16 px). */
export const ROW_INSET = 2
/** One level of the expanded outline, in cells: the status mark (12 px) and its `sm` gap (4 px) come to 16 px, so a child's mark sits under its parent's title. The terminal's mark and gap are 2 cells too. */
export const ROW_INDENT = 2
/** Gap between steps of one phase. */
export const SEGMENT_GAP = 2
/** Gap between phases. */
export const PHASE_GAP = 6
export const SEGMENT_HEIGHT = 3
export const SEGMENT_WIDTH = 14
export const MIN_SEGMENT_WIDTH = 4
/** Shortest span of the segments incl. gaps: a short plan stretches to this (capped by the box width). */
export const MIN_BAR_PX = 120
export const SEGMENT_RADIUS = 1
const PULSE_SECONDS = 1.4
const PULSE_CALM_SECONDS = 2.4
/** Narrowest running segment a piece glides along; in a narrower one the travel is too short to read, so it pulses. */
export const GLIDE_MIN_PX = 14
/** The gliding piece's share of its segment. */
const GLIDE_SHARE = 0.4
const GLIDE_SECONDS = 1.8
const GLIDE_CALM_SECONDS = 2.6

export type Palette = {
  /** Pending steps: the faint hairline. */
  track: string
  pending: string
  /** Secondary text gray (the idle strip). */
  secondary: string
  accent: string
  /** Marks drawn on top of a filled shape (the check). */
  on: string
  amber: string
  red: string
  green: string
  gray: string
  /** Usage meters: the context's 70-99 % tone, clearly darker than `amber`. */
  darkOrange: string
  /** Usage meters: a rate-limit window at 100 %. */
  maroon: string
}

export const PALETTES: Record<'light' | 'dark', Palette> = {
  light: {
    track: '#E3E5E9',
    pending: '#B4B9C1',
    secondary: '#6E7480',
    accent: '#2F6FEB',
    on: '#FFFFFF',
    amber: '#AA6600',
    red: '#D92D20',
    green: '#1F9D55',
    gray: '#9AA0A8',
    darkOrange: '#B04A00',
    maroon: '#8E1B1B',
  },
  dark: {
    track: '#3A3D44',
    pending: '#5A5F69',
    secondary: '#9AA1AD',
    accent: '#5B9DFF',
    on: '#0F1115',
    amber: '#FFB020',
    red: '#FF6B5E',
    green: '#3DD68C',
    gray: '#7B808A',
    darkOrange: '#E8751A',
    maroon: '#DD5A6E',
  },
}

/** How a segment is drawn: done, pending (faint), active, waiting (amber), error, finished (green). */
export type SegmentTone = 'done' | 'pending' | 'active' | 'waiting' | 'error' | 'finished'

export type Segment = { x: number; width: number; step: Step; phaseIndex: number; phaseTitle: string }

export type BarLayout = { segments: Segment[]; segmentWidth: number; width: number }

const fmt = (value: number): string => String(Math.round(value * 100) / 100)

/**
 * Segments of the bar: `SEGMENT_WIDTH` wide each, `SEGMENT_GAP` between steps, `PHASE_GAP` between phases.
 * When that would exceed `maxWidth` the segments shrink evenly (down to `MIN_SEGMENT_WIDTH`; below that only
 * as far as needed to fit); the gaps stay. A short plan stretches so the span is at least `MIN_BAR_PX` (or `maxWidth`).
 */
export function layoutBar(task: Task, maxWidth: number): BarLayout {
  const phases = task.phases.filter(phase => phase.steps.length > 0)
  const total = phases.reduce((sum, phase) => sum + phase.steps.length, 0)
  if (total === 0) return { segments: [], segmentWidth: 0, width: 0 }
  const gaps = (total - phases.length) * SEGMENT_GAP + (phases.length - 1) * PHASE_GAP
  let segmentWidth = SEGMENT_WIDTH
  if (total * segmentWidth + gaps > maxWidth) {
    const fit = (maxWidth - gaps) / total
    segmentWidth = fit >= MIN_SEGMENT_WIDTH ? fit : Math.max(Math.min(fit, MIN_SEGMENT_WIDTH), 1)
  } else {
    // A short plan: stretch the segments (gaps fixed) so the whole bar is at least MIN_BAR_PX, never past the box.
    const target = Math.min(MIN_BAR_PX, maxWidth)
    if (total * segmentWidth + gaps < target) segmentWidth = (target - gaps) / total
  }
  const segments: Segment[] = []
  let x = 0
  phases.forEach((phase, phaseIndex) => {
    if (phaseIndex > 0) x += PHASE_GAP
    phase.steps.forEach((step, j) => {
      if (j > 0) x += SEGMENT_GAP
      segments.push({ x, width: segmentWidth, step, phaseIndex, phaseTitle: phase.title })
      x += segmentWidth
    })
  })

  return { segments, segmentWidth, width: x }
}

/** The tone of each step of a task, by step id. Done steps are green (as the done check); stopped: all faint; finished: all green. */
export function segmentTones(task: Task): Map<string, SegmentTone> {
  const tones = new Map<string, SegmentTone>()
  const steps = task.phases.flatMap(phase => phase.steps)
  const marked = new Set<string>()
  if (task.status === 'yourTurn') {
    const next = nextOpenStep(task)
    if (next !== null) marked.add(next.id)
  } else {
    for (const step of steps) if (step.status === 'active') marked.add(step.id)
    if (marked.size === 0 && task.status === 'awaitingInput') {
      const next = nextOpenStep(task)
      if (next !== null) marked.add(next.id)
    }
  }
  const waiting = task.status === 'yourTurn' || task.status === 'awaitingInput'
  for (const step of steps) {
    let tone: SegmentTone
    if (task.status === 'done') tone = 'finished'
    else if (task.status === 'paused') tone = 'pending'
    else if (step.status === 'error') tone = 'error'
    else if (step.status === 'done') tone = 'done'
    else if (marked.has(step.id)) tone = waiting ? 'waiting' : 'active'
    else tone = 'pending'
    tones.set(step.id, tone)
  }

  return tones
}

const TONE_CLASS: Record<SegmentTone, string> = { done: 'sd', pending: 'sp', active: 'sa', waiting: 'sw', error: 'se', finished: 'sg' }

export function vars(palette: Palette): string {
  return `--tr:${palette.track};--se:${palette.secondary};--pe:${palette.pending};--ac:${palette.accent};--on:${palette.on};--am:${palette.amber};--rd:${palette.red};--gn:${palette.green};--gy:${palette.gray};--do:${palette.darkOrange};--mr:${palette.maroon}`
}

function stepTitle(step: Step, now: number, lang: Lang): string {
  const parts = [escapeXml(step.title)]
  // A running step's time grows every second; in the tooltip it would change the SVG source on each clock tick, the
  // host would swap the drawing and its CSS motion would restart. The row's elapsed text carries the live time.
  // The same holds for a finished step an agent still works on (its attempt is open).
  const counting = step.status === 'active' || (step.attemptLog ?? []).some(attempt => attempt.endedAt === undefined)
  const duration = counting ? 0 : stepDurationMs(step, now)
  if (duration > 0) parts.push(formatDuration(duration, lang))
  if ((step.attempts ?? 0) > 1) parts.push(`↻${step.attempts}`)

  return parts.join(' · ')
}

function styleSheet(p: string, theme: BarTheme, motion = true): string {
  const root = theme === 'dark' ? vars(PALETTES.dark) : vars(PALETTES.light)
  const auto = theme === 'auto' ? `@media (prefers-color-scheme:dark){.${p}{${vars(PALETTES.dark)}}}` : ''

  return [
    `.${p}{${root}}`,
    auto,
    `.${p} .sd{fill:var(--gn)}`,
    `.${p} .sp{fill:var(--tr)}`,
    `.${p} .t{fill:var(--tr)}`,
    `.${p} .sa{fill:var(--ac)}`,
    `.${p} .sw{fill:var(--am)}`,
    `.${p} .se{fill:var(--rd)}`,
    `.${p} .sg{fill:var(--gn)}`,
    `.${p} .ck{fill:none;stroke:var(--on);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}`,
    `.${p} .fg{fill:var(--gn)}`,
    `.${p} .er{fill:var(--rd)}`,
    `.${p} .dc{fill:var(--ac)}`,
    `.${p} .dm{fill:var(--am)}`,
    `.${p} .dg{fill:var(--gy)}`,
    `.${p} .ac{fill:var(--se)}`,
    ...(motion ? [`.${p} .pu{animation:${p}pu ${PULSE_SECONDS}s ease-in-out infinite}`,
    `.${p} .pu.sl{animation-duration:${PULSE_CALM_SECONDS}s}`,
    `@keyframes ${p}pu{0%,100%{opacity:1}50%{opacity:.45}}`,
    `.${p} .lo{opacity:.35}`,
    `.${p} .mv{fill:var(--ac);transform-box:fill-box;animation:${p}mv ${GLIDE_SECONDS}s ease-in-out infinite}`,
    `.${p} .mv.sl{animation-duration:${GLIDE_CALM_SECONDS}s}`,
    // From just before the segment to just past it, in shares of the piece's own width.
    `@keyframes ${p}mv{from{transform:translateX(-100%)}to{transform:translateX(${fmt(100 / GLIDE_SHARE)}%)}}`,
    // Reduce motion: no pulse and no gliding piece, the segment is still and full.
    `@media (prefers-reduced-motion:reduce){.${p} .pu{animation:none}.${p} .lo{opacity:1}.${p} .mv{display:none}}`] : []),
  ]
    .filter(line => line !== '')
    .join('')
}

/** A running segment in motion: a faint full segment with a short piece gliding along it (cut at its edges), or a pulse when it is too narrow. */
function runningSegment(x: number, y: string, width: number, calm: boolean): string {
  const slow = calm ? ' sl' : ''
  const box = `y="${y}" width="${width}" height="${SEGMENT_HEIGHT}"`
  if (width < GLIDE_MIN_PX) return `<rect class="sa pu${slow}" x="${x}" ${box} rx="${SEGMENT_RADIUS}"/>`

  return (
    `<rect class="sa lo" x="${x}" ${box} rx="${SEGMENT_RADIUS}"/>` +
    `<svg x="${x}" ${box}><rect class="mv${slow}" x="0" y="0" width="${fmt(width * GLIDE_SHARE)}" height="${SEGMENT_HEIGHT}" rx="${SEGMENT_RADIUS}"/></svg>`
  )
}

function document(p: string, width: number, height: number, body: string, css: string, title = ''): string {
  const w = fmt(width)
  const tip = title === '' ? '' : `<title>${escapeXml(title)}</title>`

  return `<svg xmlns="http://www.w3.org/2000/svg" class="${p}" width="${w}" height="${height}" viewBox="0 0 ${w} ${height}">${tip}<defs><style>${css}</style></defs>${body}</svg>`
}

/** An invisible `width` x `height` px hit box whose only content is a native `<title>` tooltip with the full title. */
export function titleHitSvg(fullTitle: string, width: number, height: number): string {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><title>${escapeXml(fullTitle)}</title><rect fill="#000" fill-opacity="0" x="0" y="0" width="${w}" height="${h}"/></svg>`
}

/** The no-plan activity strip: as long as a short plan's bar, never past `maxWidth`. */
export function stripWidth(maxWidth: number): number {
  return Math.floor(Math.max(Math.min(MIN_BAR_PX, maxWidth), 0))
}

/** The box `barSvg` draws for `task` within `maxWidth`: exactly the span of its segments (or of the strip), so nothing is left empty. */
export function barBoxWidth(task: Task, maxWidth: number): number {
  const width = task.status === 'noPlan' ? 0 : layoutBar(task, maxWidth).width

  // Whole pixels: the box never cuts a segment.
  return Math.ceil((width === 0 ? stripWidth(maxWidth) : width) - 0.001)
}

/**
 * The step bar in a box `BAR_HEIGHT` tall and as wide as it draws (`barBoxWidth`): the segments' span, at most `width`.
 * `noPlan` (or a task without steps) draws a thin flat activity strip of `stripWidth`, so the text after the bar
 * always follows right behind it.
 */
export function barSvg(task: Task, opts: BarOptions): string {
  const p = (opts.idPrefix ?? 'pb').replace(/[^a-zA-Z0-9]/g, '') || 'pb'
  const layout = task.status === 'noPlan' ? { segments: [] as Segment[], segmentWidth: 0, width: 0 } : layoutBar(task, opts.width)
  // A whole pixel row: the 3 px lines stay crisp. 5 (not 4.5) puts them on the optical centre of the text's x-height.
  const y = String(Math.floor((BAR_HEIGHT - SEGMENT_HEIGHT) / 2) + 1)

  if (layout.segments.length === 0) {
    const live = opts.live === true
    const strip = stripWidth(opts.width)
    // Running work: the active tone (blue), the same as an active step. Idle: the neutral gray strip.
    const line =
      live && opts.shimmer
        ? runningSegment(0, y, strip, true)
        : `<rect class="${live ? 'sa' : 'ac'}" x="0" y="${y}" width="${strip}" height="${SEGMENT_HEIGHT}" rx="${SEGMENT_RADIUS}"${live ? '' : ' opacity=".5"'}/>`
    const body =
      `<rect class="t" x="0" y="${y}" width="${strip}" height="${SEGMENT_HEIGHT}" rx="${SEGMENT_RADIUS}"/>` + line

    return document(p, strip, BAR_HEIGHT, body, styleSheet(p, opts.theme), opts.title)
  }

  const tones = segmentTones(task)
  const lang = opts.lang ?? 'en'
  const live = task.status === 'running'
  const pulsing = opts.shimmer && live
  let body = ''
  let phase = -1
  layout.segments.forEach(segment => {
    if (segment.phaseIndex !== phase) {
      if (phase !== -1) body += '</g>'
      phase = segment.phaseIndex
      body += `<g><title>${escapeXml(segment.phaseTitle)}</title>`
    }
    const tone = tones.get(segment.step.id) ?? 'pending'
    // Whole pixels too: each edge rounds on its own, so gaps stay 2 px / 6 px and nothing blurs.
    const left = Math.round(segment.x)
    const w = Math.max(Math.round(segment.x + segment.width) - left, 1)
    const drawn =
      pulsing && tone === 'active'
        ? runningSegment(left, y, w, task.calm === true)
        : `<rect class="${TONE_CLASS[tone]}" x="${left}" y="${y}" width="${w}" height="${SEGMENT_HEIGHT}" rx="${SEGMENT_RADIUS}"/>`
    const hitLeft = Math.max(left - HIT_REACH, 0)
    const hitX = String(hitLeft)
    const hitW = String(Math.round(segment.x + segment.width) + HIT_REACH - hitLeft)
    body +=
      `<g><title>${stepTitle(segment.step, opts.now, lang)}</title>` +
      drawn +
      `<rect fill="#000" fill-opacity="0" x="${hitX}" y="0" width="${hitW}" height="${BAR_HEIGHT}"/></g>`
  })
  body += '</g>'

  return document(p, barBoxWidth(task, opts.width), BAR_HEIGHT, body, styleSheet(p, opts.theme), opts.title)
}

export const STATUS_DOT_SIZE = 12

/** The status dot, drawn from the same palette as the bar: check when done, red when failed, amber when waiting. Still: no motion. */
export function statusDotSvg(task: Task, opts: { theme: BarTheme; idPrefix?: string; now?: number; live?: boolean }): string {
  const p = (opts.idPrefix ?? 'pd').replace(/[^a-zA-Z0-9]/g, '') || 'pd'
  const c = STATUS_DOT_SIZE / 2
  let body: string
  switch (task.status) {
    case 'done':
      body = `<circle class="fg" cx="${c}" cy="${c}" r="${c}"/><path class="ck" d="M3.4 6.2l1.8 1.8 3.4-3.6"/>`
      break
    case 'error':
      body = `<circle class="er" cx="${c}" cy="${c}" r="4.5"/>`
      break
    case 'awaitingInput':
      body = `<circle class="dm" cx="${c}" cy="${c}" r="4.5"/>`
      break
    case 'paused':
      body = `<circle class="dg" opacity=".6" cx="${c}" cy="${c}" r="4.5"/>`
      break
    case 'noPlan':
      body = `<circle class="${opts.live === true ? 'dc' : 'dg'}" cx="${c}" cy="${c}" r="4.5"/>`
      break
    default:
      body = `<circle class="dc" cx="${c}" cy="${c}" r="4.5"/>`
  }

  return document(p, STATUS_DOT_SIZE, STATUS_DOT_SIZE, body, styleSheet(p, opts.theme, false))
}
