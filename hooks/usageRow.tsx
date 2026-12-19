import type { ElementTable, RenderElement } from 'claude-code'

import { ROW_INSET } from './barSvg'
import { MESSAGES, displayWidth } from './i18n'
import type { Lang } from './i18n'
import { fillOf, needsCompact } from './usage'
import type { Meter, Tone, UsageSnap } from './usage'
import { desktopSlots, planColumns, terminalSlots } from './usageLayout'
import type { Plan, Slots } from './usageLayout'
import { METER_HEIGHT, meterSvg } from './usageSvg'
import { SMALL_SIZE } from './typeScale'

/** Host Box widths, gaps and paddings are in cells; one desktop cell is 8 px. Svg width/height stay in px. */
const CELL_PX = 8

// The usage row: tight groups a constant gap apart (only the 3 px track is an SVG, the texts are host Text), a flat track each, then "NN%", the label and the time to
// the reset (muted). The first group is the context; from 70 % a small muted "compact" link sits right after its label. A meter past
// its blue range colours its percent like its track. When the row is short the parts go in this order: countdowns,
// labels, percents; the tracks and the link stay (usageLayout has the math).
// Pure: builds elements from the table it is given (no `$`, no I/O).

export type UsageDesktopElements = Pick<ElementTable<'desktop'>, 'Box' | 'Text' | 'Button' | 'Svg'>
export type UsageTerminalElements = Pick<ElementTable<'terminal'>, 'Box' | 'Text' | 'Button'>

export type UsageOptions = {
  lang: Lang
  snap: UsageSnap
  meters: readonly Meter[]
  /** The compact link shows (no turn running, no compaction under way). */
  canCompact: boolean
  onCompact: () => void
  /** Room of the row, in px on the desktop and in cells in the terminal. */
  width: number
  /** The fill follows a changed percent over 300 ms (the media query still turns it off under reduced motion). */
  motion?: boolean
}

/** Cells of a terminal track. */
export const TERMINAL_TRACK_CELLS = 6
const CELL = '━'

type Style = { color: 'permission' | 'warning' | 'error'; bold: boolean }

/** The nearest theme keys: dark orange has none, so it is `warning` in bold, maroon is `error` in bold. */
export const TERMINAL_STYLE: Record<Tone, Style> = {
  blue: { color: 'permission', bold: false },
  orange: { color: 'warning', bold: false },
  darkOrange: { color: 'warning', bold: true },
  red: { color: 'error', bold: false },
  maroon: { color: 'error', bold: true },
}

/** The colour key a meter's text takes; undefined in the blue range (normal text). */
const textColor = (tone: Tone): 'warning' | 'error' | undefined => (tone === 'blue' ? undefined : TERMINAL_STYLE[tone].color === 'error' ? 'error' : 'warning')

/** The compact link shows: from 70 % context, between turns. */
const showCompact = (opts: UsageOptions): boolean => opts.canCompact && needsCompact(opts.snap)

export type UsagePlan = { plan: Plan; slots: Slots }

const planOf = (opts: UsageOptions, slots: Slots): UsagePlan => ({ slots, plan: planColumns(slots, opts.width, showCompact(opts)) })

/** The desktop row's groups for these options (px). */
export function desktopPlan(opts: UsageOptions): UsagePlan {
  return planOf(opts, desktopSlots(opts.meters, opts.lang))
}

/** The terminal row's groups for these options (cells). */
export function terminalPlan(opts: UsageOptions): UsagePlan {
  return planOf(opts, terminalSlots(opts.meters, opts.lang))
}

export function desktopUsage(el: UsageDesktopElements, opts: UsageOptions): RenderElement | null {
  const { Box, Text, Button, Svg } = el
  if (opts.meters.length === 0) return null
  const used = desktopPlan(opts)
  const { plan, slots } = used
  const link = plan.linkArea > 0
  const words = MESSAGES[opts.lang].usage
  const hasLabel = plan.detail === 'full' || plan.detail === 'noReset'
  // A fixed blank run of exact width between two parts of a group (no text estimate is in it).
  const spacer = (key: string, px: number): RenderElement => <Box key={key} width={px / CELL_PX} flexShrink={0} />

  // Only the 3 px track is a picture; percent, label, countdown and link are host Text on one centre line (alignItems centre).
  // A group is exactly as wide as its content, groups are a constant `colGap` apart and nothing is reserved after a group's
  // last element, so every visible gap between groups is the same. Link showing: left-aligned at the inset. No link: centred.
  return (
    <Box key="usage-row" flexDirection="row" alignItems="center" justifyContent={link ? 'flex-start' : 'center'} gap={slots.colGap / CELL_PX} paddingLeft={ROW_INSET + plan.inset / CELL_PX} paddingRight={ROW_INSET}>
      {opts.meters.slice(0, plan.shown).map(meter => {
        const color = textColor(meter.tone)

        return (
          <Box key={`meter-${meter.id}`} flexDirection="row" alignItems="center" flexShrink={0}>
            <Svg isInteractive source={meterSvg({ percent: meter.percent, tone: meter.tone, tip: meter.tip, track: plan.track, motion: opts.motion !== false })} alt={meter.alt} width={plan.track} height={METER_HEIGHT} />
            {plan.detail === 'trackOnly' ? null : spacer('gap-pct', slots.gap)}
            {plan.detail === 'trackOnly' ? null : (
              <Text key="pct" tabular weight="medium" size={SMALL_SIZE} {...(color === undefined ? {} : { color })}>
                {`${meter.percent}%`}
              </Text>
            )}
            {hasLabel && meter.label !== '' ? spacer('gap-label', slots.labelGap) : null}
            {hasLabel && meter.label !== '' ? (
              <Text key="label" dimColor size={SMALL_SIZE}>
                {meter.label}
              </Text>
            ) : null}
            {plan.detail === 'full' && meter.reset !== '' ? spacer('gap-reset', slots.gap) : null}
            {plan.detail === 'full' && meter.reset !== '' ? (
              <Text key="reset" dimColor size={SMALL_SIZE}>
                {meter.reset}
              </Text>
            ) : null}
            {meter.isContext && link ? spacer('gap-link', slots.gap) : null}
            {meter.isContext && link ? (
              <Button key="compact" label={words.compact} plain onPress={opts.onCompact}>
                <Text dimColor underline size={SMALL_SIZE}>
                  {words.compactLink}
                </Text>
              </Button>
            ) : null}
          </Box>
        )
      })}
    </Box>
  )
}

export function terminalUsage(el: UsageTerminalElements, opts: UsageOptions): RenderElement | null {
  const { Box, Text, Button } = el
  if (opts.meters.length === 0) return null
  const used = terminalPlan(opts)
  const { plan, slots } = used
  const link = plan.linkArea > 0
  const words = MESSAGES[opts.lang].usage
  const hasLabel = plan.detail === 'full' || plan.detail === 'noReset'
  const blank = ' '.repeat(slots.gap)
  const shown = opts.meters.slice(0, plan.shown)
  // The cells each group really takes (its text as drawn, nothing reserved); the context's includes the link while it shows.
  const widthOf = (meter: Meter): number => {
    let cells = plan.track
    if (plan.detail !== 'trackOnly') cells += slots.gap + `${meter.percent}%`.length
    if (hasLabel && meter.label !== '') cells += slots.labelGap + displayWidth(meter.label)
    if (plan.detail === 'full' && meter.reset !== '') cells += slots.gap + displayWidth(meter.reset)
    if (meter.isContext && link) cells += slots.gap + displayWidth(words.compactLink)

    return cells
  }
  const total = shown.reduce((sum, meter) => sum + widthOf(meter), 0) + Math.max(shown.length - 1, 0) * slots.colGap
  // No link: the block is centred in the available cells by padding its left; with the link it stays left-aligned.
  const left = link ? 0 : Math.max(Math.floor((opts.width - total) / 2), 0)

  return (
    <Box key="usage-row" flexDirection="row" gap={slots.colGap} paddingLeft={left}>
      {shown.map(meter => {
        const filled = fillOf(meter.percent, plan.track)
        const style = TERMINAL_STYLE[meter.tone]
        const color = textColor(meter.tone)

        return (
          <Box key={`meter-${meter.id}`} flexDirection="row" flexShrink={0}>
            <Text wrap="clip">
              <Text key="fill" color={style.color} weight={style.bold ? 'bold' : 'regular'}>
                {CELL.repeat(filled)}
              </Text>
              <Text key="track" color="inactive" dimColor>
                {CELL.repeat(plan.track - filled)}
              </Text>
              {plan.detail === 'trackOnly' ? null : (
                <Text key="pct" {...(color === undefined ? {} : { color, weight: style.bold ? 'bold' : 'regular' })}>
                  {`${blank}${meter.percent}%`}
                </Text>
              )}
              {hasLabel && meter.label !== '' ? (
                <Text key="label" dimColor>
                  {`${' '.repeat(slots.labelGap)}${meter.label}`}
                </Text>
              ) : null}
              {plan.detail === 'full' && meter.reset !== '' ? (
                <Text key="reset" dimColor>
                  {`${blank}${meter.reset}`}
                </Text>
              ) : null}
            </Text>
            {meter.isContext && link ? (
              <Box key="usage-compact" flexDirection="row" flexShrink={0}>
                <Text key="gap">{blank}</Text>
                <Button key="compact" label={words.compact} plain dimColor onPress={opts.onCompact}>
                  <Text dimColor>{words.compactLink}</Text>
                </Button>
              </Box>
            ) : null}
          </Box>
        )
      })}
    </Box>
  )
}
