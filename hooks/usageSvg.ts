import { BAR_HEIGHT, PALETTES, SEGMENT_HEIGHT, SEGMENT_RADIUS, STATUS_DOT_INSET, vars } from './barSvg'
import { escapeXml } from './format'
import { displayWidth } from './i18n'
import { fillOf } from './usage'
import type { Tone } from './usage'

// One usage meter as an SVG: the same flat 3 px track as the progress bar's segments (height, radius, track colour), a
// fixed width of whole pixels, filled to the percent. Theme: the light palette plus a dark override.

export const METER_WIDTH = 72

/** Blank pixels left of the track: the track starts where the progress row's status dot starts (its circle, not its box). */
export const METER_INSET = STATUS_DOT_INSET

/** The SVG's width: the inset and the track. */
export const METER_BOX_WIDTH = METER_INSET + METER_WIDTH

/** The Compact now pill: whole pixels, a 1 px neutral border (the track colour), no fill, no accent colour. */
export const PILL_HEIGHT = 20
export const PILL_STROKE = 1
export const PILL_RADIUS = 6
export const PILL_PADDING_X = 8
export const PILL_FONT_SIZE = 12

/** The pill's width: the label by the same estimate as the row texts (7.6 px a cell at 14 px, scaled to 12 px), plus the padding and the border. */
export function pillWidth(label: string): number {
  return Math.ceil(displayWidth(label) * 7.6 * (PILL_FONT_SIZE / 14)) + 2 * PILL_PADDING_X + 2 * PILL_STROKE
}

const CLASS: Record<Tone, string> = { blue: 'mb', orange: 'mo', darkOrange: 'md', red: 'mr', maroon: 'mm' }

export function meterSvg(percent: number, tone: Tone, alt: string): string {
  const y = Math.floor((BAR_HEIGHT - SEGMENT_HEIGHT) / 2) + 1
  const fill = fillOf(percent, METER_WIDTH)
  const css =
    `.um{${vars(PALETTES.light)}}@media (prefers-color-scheme:dark){.um{${vars(PALETTES.dark)}}}` +
    '.um .t{fill:var(--tr)}.um .mb{fill:var(--ac)}.um .mo{fill:var(--am)}.um .md{fill:var(--do)}.um .mr{fill:var(--rd)}.um .mm{fill:var(--mr)}'
  const bar = fill === 0 ? '' : `<rect class="${CLASS[tone]}" x="${METER_INSET}" y="${y}" width="${fill}" height="${SEGMENT_HEIGHT}" rx="${SEGMENT_RADIUS}"/>`

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="um" width="${METER_BOX_WIDTH}" height="${BAR_HEIGHT}" viewBox="0 0 ${METER_BOX_WIDTH} ${BAR_HEIGHT}">` +
    `<title>${escapeXml(alt)}</title><defs><style>${css}</style></defs>` +
    `<rect class="t" x="${METER_INSET}" y="${y}" width="${METER_WIDTH}" height="${SEGMENT_HEIGHT}" rx="${SEGMENT_RADIUS}"/>${bar}</svg>`
  )
}

export function pillSvg(label: string): string {
  const width = pillWidth(label)
  const css =
    '.up{--tr:' + PALETTES.light.track + ';--fg:#1F2328}@media (prefers-color-scheme:dark){.up{--tr:' + PALETTES.dark.track + ';--fg:#E6E8EB}}' +
    '.up .b{fill:none;stroke:var(--tr);stroke-width:' + PILL_STROKE + '}.up .l{fill:var(--fg);font:' + PILL_FONT_SIZE + 'px system-ui,sans-serif}'
  const half = PILL_STROKE / 2

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="up" width="${width}" height="${PILL_HEIGHT}" viewBox="0 0 ${width} ${PILL_HEIGHT}">` +
    `<title>${escapeXml(label)}</title><defs><style>${css}</style></defs>` +
    `<rect class="b" x="${half}" y="${half}" width="${width - PILL_STROKE}" height="${PILL_HEIGHT - PILL_STROKE}" rx="${PILL_RADIUS}"/>` +
    `<text class="l" x="${width / 2}" y="${PILL_HEIGHT / 2}" text-anchor="middle" dominant-baseline="central">${escapeXml(label)}</text></svg>`
  )
}
