import type { Step, Task } from '../types'
import { activeStep, nextOpenStep, stepDurationMs } from './engine'
import { escapeXml, formatDuration } from './format'
import { MESSAGES } from './i18n'
import type { Lang } from './i18n'

// Pure drawing of the phased bar as one SVG document (no scripts; CSS animation and <title> only).
// One capsule per phase, width proportional to its step count, 2 px gaps; steps are dots.

export type BarTheme = 'light' | 'dark' | 'auto'

export type BarOptions = {
  width: number
  /** 'auto' emits the light palette plus a `prefers-color-scheme: dark` override. */
  theme: BarTheme
  shimmer: boolean
  /** The time the bar is drawn at; the spring and the done motion run only just after the event that causes them. */
  now: number
  /** Scopes CSS classes, keyframes and ids; set it when several bars share one HTML document. */
  idPrefix?: string
  /** Root-level tooltip (the counter): shown over the bar outside a step dot. */
  title?: string
  /** Language of the step tooltips; English when left out. */
  lang?: Lang
}

export const BAR_HEIGHT = 12
export const SEGMENT_GAP = 2
const STRIP_HEIGHT = 4
const SHIMMER_SECONDS = 1.6
const SHIMMER_STALLED_SECONDS = 3.2
/** A segment's fill springs to its new width for this long after a step in it ended. */
export const SPRING_MS = 400
/** Spring-like curve; the overshoot stays inside the track because the fill is clipped to it. */
const SPRING_CURVE = 'cubic-bezier(.34,1.56,.64,1)'
/** The bar turns green and the check is drawn only this long after the task ended. */
export const DONE_WINDOW_MS = 1000
export const GREEN_MS = 600
export const CHECK_MS = 300

export type Palette = {
  track: string
  pending: string
  accent: string
  /** Dots and rings drawn on top of the accent fill. */
  on: string
  amber: string
  red: string
  green: string
  gray: string
}

export const PALETTES: Record<'light' | 'dark', Palette> = {
  light: {
    track: '#E3E5E9',
    pending: '#B4B9C1',
    accent: '#2F6FEB',
    on: '#FFFFFF',
    amber: '#D98200',
    red: '#D92D20',
    green: '#1F9D55',
    gray: '#9AA0A8',
  },
  dark: {
    track: '#3A3D44',
    pending: '#5A5F69',
    accent: '#5B9DFF',
    on: '#0F1115',
    amber: '#FFB020',
    red: '#FF6B5E',
    green: '#3DD68C',
    gray: '#7B808A',
  },
}

export type Segment = { x: number; width: number; steps: Step[]; phaseTitle: string }

const fmt = (value: number): string => String(Math.round(value * 100) / 100)

/** Segments of the bar: widths proportional to step counts, `SEGMENT_GAP` between them, total exactly `width`. */
export function layoutSegments(task: Task, width: number): Segment[] {
  const phases = task.phases.filter(phase => phase.steps.length > 0)
  const total = phases.reduce((sum, phase) => sum + phase.steps.length, 0)
  if (total === 0) return []
  const room = width - SEGMENT_GAP * (phases.length - 1)
  let x = 0

  return phases.map(phase => {
    const segmentWidth = (room * phase.steps.length) / total
    const segment: Segment = { x, width: segmentWidth, steps: phase.steps, phaseTitle: phase.title }
    x += segmentWidth + SEGMENT_GAP

    return segment
  })
}

function vars(palette: Palette): string {
  return `--tr:${palette.track};--pe:${palette.pending};--ac:${palette.accent};--on:${palette.on};--am:${palette.amber};--rd:${palette.red};--gn:${palette.green};--gy:${palette.gray}`
}

function stepTitle(step: Step, now: number, lang: Lang): string {
  const parts = [escapeXml(step.title)]
  if (step.removedInRevision === true) parts.push(MESSAGES[lang].removedInRevision)
  const duration = stepDurationMs(step, now)
  if (duration > 0) parts.push(formatDuration(duration, lang))
  if ((step.attempts ?? 0) > 1) parts.push(`↻${step.attempts}`)

  return parts.join(' · ')
}

function styleSheet(p: string, opts: BarOptions, shimmerPx: { from: number; to: number }, seconds: number, extra = ''): string {
  const light = PALETTES.light
  const dark = PALETTES.dark
  const root = opts.theme === 'dark' ? vars(dark) : vars(light)
  const auto = opts.theme === 'auto' ? `@media (prefers-color-scheme:dark){.${p}{${vars(dark)}}}` : ''

  return [
    `.${p}{${root}}`,
    auto,
    `.${p} .t{fill:var(--tr)}`,
    `.${p} .f{fill:var(--ac)}`,
    `.${p} .fg{fill:var(--gn)}`,
    `.${p} .fy{fill:var(--gy)}`,
    `.${p} .d{fill:var(--on)}`,
    `.${p} .n{fill:var(--pe)}`,
    `.${p} .a{fill:var(--on);stroke:var(--ac);stroke-width:1.6}`,
    `.${p} .a.am{stroke:var(--am)}`,
    `.${p} .a.gy{stroke:var(--gy)}`,
    `.${p} .er{fill:var(--rd)}`,
    `.${p} .dx{fill:var(--ac)}`,
    `.${p} .dx.fy{fill:var(--gy)}`,
    `.${p} .dc{fill:var(--ac)}`,
    `.${p} .dm{fill:var(--am)}`,
    `.${p} .dg{fill:var(--gy)}`,
    `.${p} .ck{fill:none;stroke:var(--on);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}`,
    `.${p} .rs{fill:var(--rd);opacity:.5}`,
    `.${p} .ac{fill:var(--gy);opacity:.3}`,
    `.${p} .gm{stop-opacity:${opts.theme === 'dark' ? '.22' : '.4'}}`,
    auto === '' ? '' : `@media (prefers-color-scheme:dark){.${p} .gm{stop-opacity:.22}}`,
    `.${p} .pu{animation:${p}pu 1.4s ease-in-out infinite}`,
    `.${p} .pu.sl{animation-duration:2.4s}`,
    `.${p} .sh{animation:${p}sh ${seconds}s linear infinite}`,
    `@keyframes ${p}pu{0%,100%{opacity:1}50%{opacity:.35}}`,
    `@keyframes ${p}sh{from{transform:translateX(${fmt(shimmerPx.from)}px)}to{transform:translateX(${fmt(shimmerPx.to)}px)}}`,
    `.${p} .go{animation:${p}go ${GREEN_MS}ms ease-out both}`,
    `@keyframes ${p}go{from{fill:var(--ac)}to{fill:var(--gn)}}`,
    `.${p} .ck.dr{animation:${p}dr ${CHECK_MS}ms ease-out both}`,
    `@keyframes ${p}dr{from{stroke-dasharray:10;stroke-dashoffset:10}to{stroke-dasharray:10;stroke-dashoffset:0}}`,
    extra,
    // Reduce motion: no shimmer, pulses, spring, green fade or check draw; the fill just snaps.
    `@media (prefers-reduced-motion:reduce){.${p} .pu,.${p} .sh{animation:none}.${p} .sh{display:none}.${p} .go,.${p} .ck.dr,.${p} .sp{animation:none}}`,
  ]
    .filter(line => line !== '')
    .join('')
}

function document(p: string, width: number, height: number, body: string, defs: string, css: string, title = ''): string {
  const w = fmt(width)
  const tip = title === '' ? '' : `<title>${escapeXml(title)}</title>`

  return `<svg xmlns="http://www.w3.org/2000/svg" class="${p}" width="${w}" height="${height}" viewBox="0 0 ${w} ${height}">${tip}<defs><style>${css}</style>${defs}</defs>${body}</svg>`
}

/**
 * The spring of one segment: it runs while a step of the segment ended less than SPRING_MS ago, from the
 * fill without those steps. Null otherwise, so later renders draw the end state with no animation (and a
 * revision that adds steps moves the fill back at once: no step just ended). `elapsed` is how far into
 * the 400 ms the render already is, so a re-render in the window carries on instead of replaying.
 */
function springOf(segment: Segment, done: number, now: number): { fromWidth: number; elapsed: number } | null {
  let recent = 0
  let latest = Number.NEGATIVE_INFINITY
  for (const step of segment.steps) {
    if (step.status !== 'done' || step.removedInRevision === true || step.endedAt === undefined) continue
    if (now < step.endedAt || now - step.endedAt >= SPRING_MS) continue
    recent += 1
    latest = Math.max(latest, step.endedAt)
  }
  if (recent === 0) return null

  return { fromWidth: (segment.width * Math.max(done - recent, 0)) / segment.steps.length, elapsed: now - latest }
}

/**
 * The phased bar. `noPlan` (or a task without steps) draws a thin activity strip inside the same
 * outer box (`width` x BAR_HEIGHT), so a plan arriving changes the content, not the shape.
 */
export function barSvg(task: Task, opts: BarOptions): string {
  const p = (opts.idPrefix ?? 'pb').replace(/[^a-zA-Z0-9]/g, '') || 'pb'
  const segments = task.status === 'noPlan' ? [] : layoutSegments(task, opts.width)

  if (segments.length === 0) {
    const y = (BAR_HEIGHT - STRIP_HEIGHT) / 2
    const body =
      `<rect class="t" x="0" y="${fmt(y)}" width="${fmt(opts.width)}" height="${STRIP_HEIGHT}" rx="${STRIP_HEIGHT / 2}"/>` +
      `<rect class="ac pu sl" x="0" y="${fmt(y)}" width="${fmt(opts.width)}" height="${STRIP_HEIGHT}" rx="${STRIP_HEIGHT / 2}"/>`

    return document(p, opts.width, BAR_HEIGHT, body, '', styleSheet(p, opts, { from: 0, to: 0 }, SHIMMER_SECONDS), opts.title)
  }

  const active = activeStep(task)
  const paused0 = task.status === 'paused'
  // Static states keep the ring on the step the work stands at, so the current phase stays readable.
  const ringStep = task.status === 'yourTurn' ? nextOpenStep(task) : paused0 ? (active ?? nextOpenStep(task)) : active
  const paused = task.status === 'paused'
  const finished = task.status === 'done'
  const awaiting = task.status === 'awaitingInput'
  const live = task.status === 'running' || task.status === 'stalled'
  const pulsing = live || awaiting
  const activeIndex = segments.findIndex(segment => active !== null && segment.steps.some(step => step.id === active.id))
  const shimmerOn = opts.shimmer && live && activeIndex !== -1
  const seconds = task.status === 'stalled' ? SHIMMER_STALLED_SECONDS : SHIMMER_SECONDS
  const activeSegment = activeIndex === -1 ? null : (segments[activeIndex] ?? null)
  const sweep = activeSegment === null ? 0 : activeSegment.width * 0.6
  const hasError = segments.some(segment => segment.steps.some(step => step.status === 'error'))

  let defs = ''
  let extra = ''
  /** ms since the task ended while the done motion may still run, else null. */
  const doneAge = finished && task.endedAt !== undefined && opts.now >= task.endedAt && opts.now - task.endedAt < DONE_WINDOW_MS ? opts.now - task.endedAt : null
  if (hasError) {
    defs += `<pattern id="${p}st" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="rs" width="2.2" height="5"/></pattern>`
  }
  if (shimmerOn && activeSegment !== null) {
    defs +=
      `<clipPath id="${p}c"><rect x="${fmt(activeSegment.x)}" y="0" width="${fmt(activeSegment.width)}" height="${BAR_HEIGHT}" rx="${BAR_HEIGHT / 2}"/></clipPath>` +
      `<linearGradient id="${p}g"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" class="gm"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`
  }

  const fillClass = finished ? 'f fg' : paused ? 'f fy' : 'f'
  let body = ''
  segments.forEach((segment, index) => {
    const count = segment.steps.length
    const done = segment.steps.filter(step => step.status === 'done').length
    const failed = segment.steps.some(step => step.status === 'error')
    const label = escapeXml(segment.phaseTitle)
    body += `<g><title>${label}</title>`
    body += `<rect class="t" x="${fmt(segment.x)}" y="0" width="${fmt(segment.width)}" height="${BAR_HEIGHT}" rx="${BAR_HEIGHT / 2}"/>`
    if (failed) {
      body += `<rect fill="url(#${p}st)" x="${fmt(segment.x)}" y="0" width="${fmt(segment.width)}" height="${BAR_HEIGHT}" rx="${BAR_HEIGHT / 2}"/>`
    }
    if (done > 0) {
      const fillWidth = (segment.width * done) / count
      const rx = fmt(Math.min(BAR_HEIGHT / 2, fillWidth / 2))
      const spring = springOf(segment, done, opts.now)
      const green = finished && doneAge !== null && doneAge < GREEN_MS ? ' go' : ''
      if (spring === null) {
        body += `<rect class="${fillClass}${green}" x="${fmt(segment.x)}" y="0" width="${fmt(fillWidth)}" height="${BAR_HEIGHT}" rx="${rx}"/>`
      } else {
        // The fill is a clipped child so the overshoot never leaves the track. The static width is the end state.
        defs += `<clipPath id="${p}k${index}"><rect x="${fmt(segment.x)}" y="0" width="${fmt(segment.width)}" height="${BAR_HEIGHT}" rx="${BAR_HEIGHT / 2}"/></clipPath>`
        extra += `.${p} .s${index}{animation:${p}s${index} ${SPRING_MS}ms ${SPRING_CURVE} ${-spring.elapsed}ms 1 both}@keyframes ${p}s${index}{from{width:${fmt(spring.fromWidth)}px}to{width:${fmt(fillWidth)}px}}`
        body += `<g clip-path="url(#${p}k${index})"><rect class="${fillClass}${green} sp s${index}" x="${fmt(segment.x)}" y="0" width="${fmt(fillWidth)}" height="${BAR_HEIGHT}" rx="${BAR_HEIGHT / 2}"/></g>`
      }
    }
    if (shimmerOn && index === activeIndex) {
      body += `<g clip-path="url(#${p}c)"><rect class="sh" x="${fmt(segment.x)}" y="0" width="${fmt(sweep)}" height="${BAR_HEIGHT}" fill="url(#${p}g)"/></g>`
    }
    body += '</g>'
    const slot = segment.width / count
    segment.steps.forEach((step, j) => {
      const cx = fmt(segment.x + slot * (j + 0.5))
      const cy = BAR_HEIGHT / 2
      const isRing = ringStep !== null && step.id === ringStep.id && step.status !== 'done'
      let dot: string
      if (isRing) {
        const tone = awaiting ? ' am' : paused ? ' gy' : ''
        const pulse = pulsing ? ` pu${task.status === 'stalled' ? ' sl' : ''}` : ''
        dot = `<circle class="a${tone}${pulse}" cx="${cx}" cy="${cy}" r="2.8"/>`
      } else if (step.status === 'done') {
        const faded = step.removedInRevision === true ? ' opacity=".45"' : ''
        // A step done out of order can lie beyond its segment's fill: draw it in the fill colour there.
        const onFill = Number(cx) <= segment.x + (segment.width * done) / count - 2.2
        dot = `<circle class="${onFill ? 'd' : paused ? 'dx fy' : 'dx'}"${faded} cx="${cx}" cy="${cy}" r="2.2"/>`
      } else if (step.status === 'error') {
        dot = `<circle class="er" cx="${cx}" cy="${cy}" r="2.4"/>`
      } else {
        dot = `<circle class="n" cx="${cx}" cy="${cy}" r="1.8"/>`
      }
      const hit = `<circle fill="#000" fill-opacity="0" cx="${cx}" cy="${cy}" r="${fmt(Math.min(6, slot / 2))}"/>`
      body += `<g><title>${stepTitle(step, opts.now, opts.lang ?? 'en')}</title>${dot}${hit}</g>`
    })
  })
  if (paused) body = `<g opacity=".55">${body}</g>`

  const css = styleSheet(p, opts, { from: activeSegment?.width ?? 0, to: -sweep }, seconds, extra)

  return document(p, opts.width, BAR_HEIGHT, body, defs, css, opts.title)
}

export const STATUS_DOT_SIZE = 12

/** The status dot, drawn from the same palette as the bar: check when done, red when failed, amber pulse when waiting. */
export function statusDotSvg(task: Task, opts: { theme: BarTheme; idPrefix?: string; now?: number }): string {
  const p = (opts.idPrefix ?? 'pd').replace(/[^a-zA-Z0-9]/g, '') || 'pd'
  const c = STATUS_DOT_SIZE / 2
  let body: string
  switch (task.status) {
    case 'done': {
      // The check is drawn once, only just after the task ended; later renders show it whole.
      const age = opts.now !== undefined && task.endedAt !== undefined ? opts.now - task.endedAt : -1
      // It starts when the last segment's fill has landed (SPRING_MS); a re-render in the window carries on.
      const style = age >= 0 && age < DONE_WINDOW_MS ? ` class="ck dr" style="animation-delay:${SPRING_MS - age}ms"` : ' class="ck"'
      body = `<circle class="fg" cx="${c}" cy="${c}" r="${c}"/><path${style} pathLength="10" d="M3.4 6.2l1.8 1.8 3.4-3.6"/>`
      break
    }
    case 'error':
      body = `<circle class="er" cx="${c}" cy="${c}" r="4.5"/>`
      break
    case 'awaitingInput':
      body = `<circle class="dm pu" cx="${c}" cy="${c}" r="4.5"/>`
      break
    case 'paused':
      body = `<circle class="dg" opacity=".6" cx="${c}" cy="${c}" r="4.5"/>`
      break
    case 'noPlan':
      body = `<circle class="dg pu sl" cx="${c}" cy="${c}" r="4.5"/>`
      break
    default:
      body = `<circle class="dc" cx="${c}" cy="${c}" r="4.5"/>`
  }
  const css = styleSheet(p, { width: STATUS_DOT_SIZE, theme: opts.theme, shimmer: false, now: 0 }, { from: 0, to: 0 }, SHIMMER_SECONDS)

  return document(p, STATUS_DOT_SIZE, STATUS_DOT_SIZE, body, '', css)
}
