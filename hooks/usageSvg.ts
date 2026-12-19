import { PALETTES, vars } from './barSvg'
import { escapeXml } from './format'
import { TRACK_PX } from './typeScale'
import { fillOf } from './usage'
import type { Tone } from './usage'

// The usage track as an SVG: the same flat 3 px track as the progress bar's segments, vertically centred in the row's
// height. Percent, label and countdown are host Text beside it (usageRow), so nothing here estimates a text width.
// Theme: the light palette plus a dark override.

/** The SVG's height: room for the text beside it; every group has the same height, so they line up. */
export const METER_HEIGHT = 19

/** The track's centre line y (px from the top): the middle of the SVG, on a half pixel so the 3 px track is crisp. */
export const METER_CENTER = METER_HEIGHT / 2

/** The track's top: its middle (y + 1.5) is `METER_CENTER`. */
export const TRACK_Y = METER_CENTER - TRACK_PX / 2

/** Milliseconds a fill takes to follow a changed percent. */
export const FILL_MS = 300

const CLASS: Record<Tone, string> = { blue: 'mb', orange: 'mo', darkOrange: 'md', red: 'mr', maroon: 'mm' }

export type MeterDrawing = {
  percent: number
  tone: Tone
  /** Hover text; the title of the document. */
  tip: string
  /** Track width in px (also the SVG's width). */
  track: number
  /** The fill follows a changed percent over `FILL_MS`; reduced motion turns it off. */
  motion: boolean
}

const css = (motion: boolean): string =>
  `.um{${vars(PALETTES.light)}}@media (prefers-color-scheme:dark){.um{${vars(PALETTES.dark)}}}` +
  '.um .t{fill:var(--tr)}.um .mb{fill:var(--ac)}.um .mo{fill:var(--am)}.um .md{fill:var(--do)}.um .mr{fill:var(--rd)}.um .mm{fill:var(--mr)}' +
  (motion ? `.um .f{transition:width ${FILL_MS}ms ease}@media (prefers-reduced-motion:reduce){.um .f{transition:none}}` : '')

export function meterSvg(d: MeterDrawing): string {
  const fill = fillOf(d.percent, d.track)
  let body = `<rect class="t" x="0" y="${TRACK_Y}" width="${d.track}" height="${TRACK_PX}" rx="1"/>`
  if (fill > 0) body += `<rect class="f ${CLASS[d.tone]}" x="0" y="${TRACK_Y}" width="${fill}" height="${TRACK_PX}" rx="1" style="width:${fill}px"/>`

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="um" width="${d.track}" height="${METER_HEIGHT}" viewBox="0 0 ${d.track} ${METER_HEIGHT}">` +
    `<title>${escapeXml(d.tip)}</title><defs><style>${css(d.motion)}</style></defs>${body}</svg>`
  )
}
