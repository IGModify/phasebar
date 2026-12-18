import { PALETTES } from './barSvg'
import type { BarTheme, Palette } from './barSvg'
import type { MarkKind } from './expandedData'

// Small status marks of the expanded view (desktop), drawn from the same palette as the bar and
// the status dot so the colours match exactly. Pure: returns one SVG document string.

const BOX = 12

function vars(p: Palette): string {
  return `--pe:${p.pending};--ac:${p.accent};--on:${p.on};--am:${p.amber};--rd:${p.red};--gn:${p.green};--gy:${p.gray}`
}

function css(prefix: string, theme: BarTheme): string {
  const root = theme === 'dark' ? vars(PALETTES.dark) : vars(PALETTES.light)
  const auto = theme === 'auto' ? `@media (prefers-color-scheme:dark){.${prefix}{${vars(PALETTES.dark)}}}` : ''

  return [
    `.${prefix}{${root}}`,
    auto,
    `.${prefix} .gn{fill:var(--gn)}`,
    `.${prefix} .ac{fill:var(--ac)}`,
    `.${prefix} .rd{fill:var(--rd)}`,
    `.${prefix} .gy{fill:var(--gy)}`,
    `.${prefix} .rg{fill:none;stroke:var(--pe);stroke-width:1.4}`,
    `.${prefix} .ck{fill:none;stroke:var(--on);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}`,
    `.${prefix} .ex{fill:var(--on)}`,
    `.${prefix} .pl{fill:none;stroke:var(--ac);stroke-width:1.8;stroke-linecap:round}`,
    `.${prefix} .pu{animation:${prefix}pu 1.4s ease-in-out infinite}`,
    `@keyframes ${prefix}pu{0%,100%{opacity:1}50%{opacity:.35}}`,
    `@media (prefers-reduced-motion:reduce){.${prefix} .pu{animation:none}}`,
  ]
    .filter(line => line !== '')
    .join('')
}

function shape(kind: MarkKind): string {
  const c = BOX / 2
  switch (kind) {
    case 'done':
      return `<circle class="gn" cx="${c}" cy="${c}" r="${c}"/><path class="ck" d="M3.4 6.2l1.8 1.8 3.4-3.6"/>`
    case 'active':
      return `<circle class="ac pu" cx="${c}" cy="${c}" r="4.5"/>`
    case 'error':
      return `<circle class="rd" cx="${c}" cy="${c}" r="${c}"/><rect class="ex" x="5.3" y="2.8" width="1.4" height="4.2" rx=".7"/><circle class="ex" cx="${c}" cy="8.7" r=".85"/>`
    case 'stopped':
      return `<circle class="gy" opacity=".6" cx="${c}" cy="${c}" r="4.5"/>`
    default:
      return `<circle class="rg" cx="${c}" cy="${c}" r="4"/>`
  }
}

export type MarkOptions = {
  theme: BarTheme
  /** Scopes the CSS class and keyframes; set it when several marks share one HTML document. */
  idPrefix?: string
  /** Drawn faded (a step a revision left out, a finished agent). */
  faded?: boolean
}

export const MARK_SIZE = BOX

/** One mark, 12 x 12 px. */
export function markSvg(kind: MarkKind, opts: MarkOptions): string {
  const prefix = (opts.idPrefix ?? 'pm').replace(/[^a-zA-Z0-9]/g, '') || 'pm'
  const body = opts.faded === true ? `<g opacity=".45">${shape(kind)}</g>` : shape(kind)

  return `<svg xmlns="http://www.w3.org/2000/svg" class="${prefix}" width="${BOX}" height="${BOX}" viewBox="0 0 ${BOX} ${BOX}"><defs><style>${css(prefix, opts.theme)}</style></defs>${body}</svg>`
}

/** The "+" marker of a step that is new in a plan revision: accent colour, 12 x 12 px. */
export function plusSvg(opts: { theme: BarTheme; idPrefix?: string }): string {
  const prefix = (opts.idPrefix ?? 'pm').replace(/[^a-zA-Z0-9]/g, '') || 'pm'

  return `<svg xmlns="http://www.w3.org/2000/svg" class="${prefix}" width="${BOX}" height="${BOX}" viewBox="0 0 ${BOX} ${BOX}"><defs><style>${css(prefix, opts.theme)}</style></defs><path class="pl" d="M6 2.6v6.8M2.6 6h6.8"/></svg>`
}
