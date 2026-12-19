import type { ElementTable, RenderElement } from 'claude-code'

import { ROW_INSET } from './barSvg'
import { MESSAGES } from './i18n'
import type { Lang } from './i18n'
import { fillOf, needsCompact } from './usage'
import type { Meter, Tone, UsageSnap } from './usage'
import { METER_BOX_WIDTH, PILL_HEIGHT, meterSvg, pillSvg, pillWidth } from './usageSvg'

// The usage row: one flat track per meter, then "NN% label" and the time to the reset (muted), meters side by side
// on one line. A meter past its blue range colours its "NN% label" text like its track. From 70 % context a Compact now
// button sits at the end of the same line.
// Pure: builds elements from the table it is given (no `$`, no I/O).

export type UsageDesktopElements = Pick<ElementTable<'desktop'>, 'Box' | 'Text' | 'Button' | 'Svg'>
export type UsageTerminalElements = Pick<ElementTable<'terminal'>, 'Box' | 'Text' | 'Button'>

export type UsageOptions = {
  lang: Lang
  snap: UsageSnap
  meters: readonly Meter[]
  /** The Compact now button shows (no turn running, no compaction under way). */
  canCompact: boolean
  onCompact: () => void
}

/** Cells of a terminal track. */
export const TERMINAL_TRACK_CELLS = 10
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

/** The Compact now button shows: from 70 % context, between turns. */
const showCompact = (opts: UsageOptions): boolean => opts.canCompact && needsCompact(opts.snap)

export function desktopUsage(el: UsageDesktopElements, opts: UsageOptions): RenderElement | null {
  const { Box, Text, Button, Svg } = el
  if (opts.meters.length === 0) return null
  const compact = showCompact(opts)

  return (
    <Box key="usage-row" flexDirection="row" alignItems="center" justifyContent="space-between" gap="lg" paddingX={ROW_INSET}>
      <Box key="usage-meters" flexDirection="row" alignItems="center" gap="lg" flexShrink={1} minWidth={0}>
        {opts.meters.map(meter => {
          const color = textColor(meter.tone)

          return (
            <Box key={`meter-${meter.id}`} flexDirection="row" alignItems="center" gap="sm" flexShrink={0}>
              <Svg isInteractive source={meterSvg(meter.percent, meter.tone, meter.alt)} alt={meter.alt} width={METER_BOX_WIDTH} height={12} />
              <Text tabular wrap="clip" maxLines={1} {...(color === undefined ? {} : { color, weight: TERMINAL_STYLE[meter.tone].bold ? 'semibold' : 'regular' })}>
                {`${meter.percent}% ${meter.label}`}
              </Text>
              {meter.reset === '' ? null : (
                <Text key="reset" tabular dimColor wrap="clip" maxLines={1}>
                  {meter.reset}
                </Text>
              )}
            </Box>
          )
        })}
      </Box>
      {compact ? (
        <Box key="usage-compact" flexShrink={0}>
          <Button key="compact" label={MESSAGES[opts.lang].usage.compact} plain onPress={opts.onCompact}>
            <Svg source={pillSvg(MESSAGES[opts.lang].usage.compact)} alt={MESSAGES[opts.lang].usage.compact} width={pillWidth(MESSAGES[opts.lang].usage.compact)} height={PILL_HEIGHT} />
          </Button>
        </Box>
      ) : null}
    </Box>
  )
}

export function terminalUsage(el: UsageTerminalElements, opts: UsageOptions): RenderElement | null {
  const { Box, Text, Button } = el
  if (opts.meters.length === 0) return null
  const compact = showCompact(opts)

  return (
    <Box key="usage-row" flexDirection="row" justifyContent="space-between" gap={3}>
      <Box key="usage-meters" flexDirection="row" gap={3} flexShrink={1} minWidth={0}>
        {opts.meters.map(meter => {
          const filled = fillOf(meter.percent, TERMINAL_TRACK_CELLS)
          const style = TERMINAL_STYLE[meter.tone]

          return (
            <Box key={`meter-${meter.id}`} flexDirection="row" gap={1} flexShrink={0}>
              <Text wrap="clip">
                <Text key="fill" color={style.color} weight={style.bold ? 'bold' : 'regular'}>
                  {CELL.repeat(filled)}
                </Text>
                <Text key="track" color="inactive" dimColor>
                  {CELL.repeat(TERMINAL_TRACK_CELLS - filled)}
                </Text>
              </Text>
              <Text {...(textColor(meter.tone) === undefined ? {} : { color: textColor(meter.tone), weight: style.bold ? 'bold' : 'regular' })}>{`${meter.percent}% ${meter.label}`}</Text>
              {meter.reset === '' ? null : (
                <Text key="reset" dimColor>
                  {meter.reset}
                </Text>
              )}
            </Box>
          )
        })}
      </Box>
      {compact ? (
        <Box key="usage-compact" flexShrink={0}>
          <Button key="compact" label={MESSAGES[opts.lang].usage.compact} plain onPress={opts.onCompact}>
            <Text dimColor>{`[ ${MESSAGES[opts.lang].usage.compact} ]`}</Text>
          </Button>
        </Box>
      ) : null}
    </Box>
  )
}
