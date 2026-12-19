import { STATUS_DOT_INSET } from './barSvg'
import { displayWidth, MESSAGES } from './i18n'
import type { Lang } from './i18n'
import { SMALL_PX } from './typeScale'

// Layout math of the usage row, in one unit (px on the desktop, cells in the terminal). Pure: no `$`, no I/O.
//
// Each meter is one tight group: track, gap, percent, labelGap, label, gap, countdown. The widths here are ESTIMATES
// (generous on purpose: an overlap is worse than a gap) used only to decide what to drop when the row is short; they are
// never drawn: the row lays the real texts out with exact gaps and nothing reserved after a group, so every visible gap
// between groups is the constant `colGap`. The compact link takes room only while it shows, right after the context
// label. Without the link the block of groups is centred in the row (no inset); with it the row is left-aligned at the
// inset. Short row, in this order: the countdowns go, then the labels, then the percent; the track and the link stay.

export type Detail = 'full' | 'noReset' | 'noLabel' | 'trackOnly'

/** Detail levels from the most to the least. */
export const DETAILS: readonly Detail[] = ['full', 'noReset', 'noLabel', 'trackOnly']

/** What the layout needs to know of a meter. */
export type ColumnInfo = { id: string; isContext: boolean; label: string }

/** Estimated widths of one group's own text: the label, and the longest countdown (0 for the context, which has none). */
export type Column = { isContext: boolean; label: number; reset: number }

export type Slots = {
  /** Blank space left of the first track. */
  inset: number
  track: number
  /** The least a track shrinks to when even the track-only row does not fit. */
  trackMin: number
  /** Space between track and percent, and between label and countdown (and before the link). */
  gap: number
  /** Space between percent and label. */
  labelGap: number
  /** Constant space between groups. */
  colGap: number
  /** The percent's estimated width: that of "100%" (planning only). */
  pct: number
  /** The compact link's width; 0 without a context column. */
  link: number
  columns: readonly Column[]
}

export type Plan = {
  detail: Detail
  track: number
  /** Estimated content width of every drawn group (the link included while it shows). */
  widths: readonly number[]
  /** How many groups are drawn (the context first, then the windows; the last ones are dropped only when nothing else fits). */
  shown: number
  /** Width of the context group's link area (gap included); 0 while the link is hidden or without a context. */
  linkArea: number
  /** Blank space left of the first group: the inset while the compact link shows (left-aligned row), 0 otherwise (the block is centred). */
  inset: number
  /** The row (estimated): inset, the groups and the gaps between. */
  total: number
}

const hasPct = (detail: Detail): boolean => detail !== 'trackOnly'
const hasLabel = (detail: Detail): boolean => detail === 'full' || detail === 'noReset'

/** The width of one group at `detail` and `track`; `link` adds the compact link to the context group. */
function groupWidth(s: Slots, column: Column, detail: Detail, track: number, link: boolean): number {
  let width = track
  if (hasPct(detail)) width += s.gap + s.pct
  if (hasLabel(detail)) width += s.labelGap + column.label
  if (detail === 'full' && column.reset > 0) width += s.gap + column.reset
  if (link && column.isContext && s.link > 0) width += s.gap + s.link

  return width
}

/**
 * Picks the richest detail whose row fits `avail`; the track shrinks (down to `trackMin`) before anything is dropped, and
 * trailing groups are dropped last. Never wider than `avail` unless one track-only group at its least is already wider.
 * `link`: the compact link shows now (only then it takes room).
 */
export function planColumns(s: Slots, avail: number, link: boolean): Plan {
  const make = (detail: Detail, track: number, shown: number): Plan => {
    const widths = s.columns.slice(0, shown).map(column => groupWidth(s, column, detail, track, link))
    const inset = link ? s.inset : 0
    const total = inset + widths.reduce((sum, width) => sum + width, 0) + Math.max(shown - 1, 0) * s.colGap
    const linkArea = link && s.columns[0]?.isContext === true && s.link > 0 ? s.gap + s.link : 0

    return { detail, track, widths, shown, linkArea, inset, total }
  }
  const count = s.columns.length
  for (const detail of DETAILS) {
    const plan = make(detail, s.track, count)
    if (plan.total <= avail) return plan
  }
  for (let track = s.track - 1; track >= s.trackMin; track--) {
    const plan = make('trackOnly', track, count)
    if (plan.total <= avail) return plan
  }
  let plan = make('trackOnly', s.trackMin, count)
  for (let shown = count - 1; shown >= 1 && plan.total > avail; shown--) plan = make('trackOnly', s.trackMin, shown)

  return plan
}

/** The longest realistic countdown of a window in `lang`: "4h 59m" for the 5h window, "6d 23h" for the 7d one, the widest form for any other. */
export function worstCountdown(lang: Lang, id: string = ''): string {
  const words = MESSAGES[lang]
  if (id === 'five_hour') return words.hoursMinutes('4', '59')
  if (id === 'seven_day') return words.usage.days('6', '23')
  const list = [words.usage.minutes('59'), words.hoursMinutes('47', '59'), words.usage.days('29', '23')]

  return list.reduce((widest, text) => (displayWidth(text) > displayWidth(widest) ? text : widest))
}

/** Em per display cell of the desktop face (digits are tabular, so a little wide); generous on purpose: an overlap is worse than a gap. */
const EM_PER_CELL = 0.6

/** Text width in px at `size` px, by display cells. */
export const textPx = (text: string, size: number): number => Math.ceil(displayWidth(text) * EM_PER_CELL * size)

/** Desktop sizes in px. */
export const DESKTOP = { inset: STATUS_DOT_INSET, track: 48, trackMin: 24, gap: 8, labelGap: 4, colGap: 24 } as const

/** The width of "100%" in tabular figures at the small size: three digits of 0.6 em and a percent sign of 0.9 em. */
export const PCT_PX = Math.ceil(SMALL_PX * (3 * 0.6 + 0.9))

/** The desktop slots for these meters in `lang`. */
export function desktopSlots(meters: readonly ColumnInfo[], lang: Lang, inset: number = DESKTOP.inset): Slots {
  const hasContext = meters[0]?.isContext === true

  return {
    inset,
    track: DESKTOP.track,
    trackMin: DESKTOP.trackMin,
    gap: DESKTOP.gap,
    labelGap: DESKTOP.labelGap,
    colGap: DESKTOP.colGap,
    pct: PCT_PX,
    link: hasContext ? textPx(MESSAGES[lang].usage.compactLink, SMALL_PX) : 0,
    columns: meters.map(meter => ({
      isContext: meter.isContext,
      label: textPx(meter.label, SMALL_PX),
      reset: meter.isContext ? 0 : textPx(worstCountdown(lang, meter.id), SMALL_PX),
    })),
  }
}

/** Terminal sizes in cells. */
export const TERMINAL = { track: 6, trackMin: 4, gap: 1, labelGap: 1, colGap: 3 } as const

/** The terminal slots, in cells. */
export function terminalSlots(meters: readonly ColumnInfo[], lang: Lang): Slots {
  const hasContext = meters[0]?.isContext === true

  return {
    inset: 0,
    track: TERMINAL.track,
    trackMin: TERMINAL.trackMin,
    gap: TERMINAL.gap,
    labelGap: TERMINAL.labelGap,
    colGap: TERMINAL.colGap,
    pct: 4,
    link: hasContext ? displayWidth(MESSAGES[lang].usage.compactLink) : 0,
    columns: meters.map(meter => ({
      isContext: meter.isContext,
      label: displayWidth(meter.label),
      reset: meter.isContext ? 0 : displayWidth(worstCountdown(lang, meter.id)),
    })),
  }
}
