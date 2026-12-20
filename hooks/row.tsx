import type { ElementTable, RenderElement } from 'claude-code'

import type { AgentRow, Task } from '../types'
import { barSvg, statusDotSvg, titleHitSvg, BAR_HEIGHT, ROW_INSET, STATUS_DOT_SIZE } from './barSvg'
import type { BarTheme } from './barSvg'
import { counterText } from './bridge'
import { withAgentSegments } from './engine'
import { stripBarTask } from './expandedData'
import type { Lang } from './i18n'
import { MESSAGES } from './i18n'
import { SMALL_SIZE } from './typeScale'
import { cutToWidth, elapsedText, rowLabel, rowLayout, mainWorking, rowParts, rowTitle, stateLabel, stepCountText, stripLive } from './rowText'

// Compact row of the desktop surface: dot · title · step segments · label · step count · elapsed · buttons.
// The bar's box is as wide as its segments draw, so the step text follows right behind it; title and step text are
// cut to the widths rowLayout hands out (the title keeps its room first).
// Pure: it only builds elements from the table it is given (no `$`, no I/O).

export type RowElements = Pick<ElementTable<'desktop'>, 'Box' | 'Text' | 'Button' | 'Svg'>

export type RowOptions = {
  now: number
  /** Width of the row in px; the bar takes what the text leaves (see rowLayout). */
  rowWidth: number
  shimmer: boolean
  /** The theme the SVGs draw in; the desktop gives no theme to a render, so use 'auto'. */
  theme: BarTheme
  /** The one-line activity shown when there is no plan. */
  activity: string | null
  collapsed: boolean
  /** The expanded view is open: it lists the agents, so the row leaves its agents suffix out. */
  expanded?: boolean
  /** Language of the texts; English when left out. */
  lang?: Lang
  /** Button handlers; no-ops until the UI is wired up. */
  onCollapse?: () => void
}

/** What the status dot says to a screen reader. */
function dotAlt(task: Task, lang: Lang): string {
  const words = MESSAGES[lang]
  switch (task.status) {
    case 'noPlan':
      return words.session
    case 'running':
      return words.markAlt.active
    case 'awaitingInput':
      return words.awaitingInput
    case 'error':
      return words.error
    case 'yourTurn':
      return words.yourTurn
    case 'paused':
      return words.paused
    case 'done':
      return words.done
  }
}

/** The status word takes the state's colour (theme keys follow the person's theme); other states stay secondary. */
const STATE_COLOR: Partial<Record<Task['status'], 'warning' | 'error' | 'inactive'>> = {
  yourTurn: 'warning',
  awaitingInput: 'warning',
  error: 'error',
  paused: 'inactive',
}

function noop(): void {
  // Wired up in a later step.
}

/** Pixels a Box cell stands for on the desktop. */
const PX_PER_CELL = 8

/** Margin on the title's pre-cut budget: the host's ellipsis does the real cut. */
const TITLE_SLACK = 1.12

export function compactRow(el: RowElements, task: Task, agents: AgentRow[], opts: RowOptions): RenderElement {
  const { Box, Text, Button, Svg } = el
  const onCollapse = opts.onCollapse ?? noop
  const lang = opts.lang ?? 'en'
  const fullTitle = rowTitle(task, agents, lang, opts.activity)
  const live = stripLive(task, agents, opts.activity)
  // Right of the bar only the short state word: the step and agent text are in the expanded view and the tooltips.
  const parts = stateLabel(rowParts(task, agents, opts.activity, lang, opts.expanded === true))
  // The bar and the n/m count also draw the unbound agents of the task as segments.
  const drawn = withAgentSegments(task, agents)
  // The strip's bar: one segment per agent row of the expanded list (a plain task: the same as `drawn`).
  const barTask = task.status === 'noPlan' ? stripBarTask(task, agents, undefined, mainWorking(opts.activity, agents, lang)) : drawn
  const layout = rowLayout(drawn, parts, opts.now, opts.rowWidth - 2 * ROW_INSET * PX_PER_CELL, fullTitle, lang, barTask)
  // The estimate (7.6 px a cell) runs a little wide of the real face, so the pre-cut gets a margin; the Text's own
  // truncate-end (flexShrink 1, minWidth 0) makes the final cut, only when the row truly cannot fit the title.
  const title = cutToWidth(fullTitle, Math.ceil(layout.titleWidth * TITLE_SLACK))
  // Cut title: an invisible interactive SVG over it carries the full title as a native tooltip.
  const cut = title !== fullTitle
  const alt = rowLabel(task, agents, opts.activity, lang)
  const bar = barSvg(barTask, { width: layout.barWidth, theme: opts.theme, shimmer: opts.shimmer, now: opts.now, lang, live, ...(task.status === 'noPlan' ? {} : { title: counterText(drawn, lang) }) })
  const dot = statusDotSvg(task, { theme: opts.theme, now: opts.now, live })

  const dotEl = (
    <Box flexShrink={0}>
      <Svg isInteractive source={dot} alt={dotAlt(task, lang)} width={STATUS_DOT_SIZE} height={STATUS_DOT_SIZE} />
    </Box>
  )
  // Box sizes are cells on the desktop, so no Box gets a numeric width: only flex rules decide. The title and the
  // step text are cut by rowLayout's budget beforehand; the shrink factors are only a safety net if the font runs
  // wider than the estimate (the step text gives way first, then the title); the one flexible space of the row is
  // between the end of the left cluster and the right cluster.
  // Hierarchy: the title is primary and semibold, the step text secondary and regular, count and time tertiary.
  const dotTitleEl = (
    <Box key="dot-title" flexDirection="row" alignItems="center" gap="sm" flexShrink={1} minWidth={0}>
      <Box flexShrink={0}>
        <Svg isInteractive source={dot} alt={dotAlt(task, lang)} width={STATUS_DOT_SIZE} height={STATUS_DOT_SIZE} />
      </Box>
      <Box {...(cut ? { key: 'title' } : {})} flexShrink={1} minWidth={0}>
        <Text weight="semibold" wrap="truncate-end">
          {title}
        </Text>
        {cut ? (
          <Box key="title-tip" position="absolute" top={0} left={0}>
            <Svg isInteractive source={titleHitSvg(fullTitle, layout.titleWidth, BAR_HEIGHT)} alt={fullTitle} width={Math.max(1, Math.round(layout.titleWidth))} height={BAR_HEIGHT} />
          </Box>
        ) : null}
      </Box>
    </Box>
  )
  const barEl = (
    <Box key="bar" flexShrink={0}>
      <Svg isInteractive source={bar} alt={alt || counterText(drawn, lang)} width={layout.barBox} height={BAR_HEIGHT} />
    </Box>
  )
  // The state word takes the state's colour; nothing else is written here (no step or agent text).
  const wordColor = STATE_COLOR[task.status]
  const stepEl =
    parts.fixed === '' ? null : (
      <Box key="step" flexShrink={4} minWidth={0}>
        <Text weight="medium" wrap="truncate-end" {...(wordColor === undefined ? { dimColor: true } : { color: wordColor })}>
          {parts.fixed}
        </Text>
      </Box>
    )
  const count = stepCountText(drawn)
  const tail = (
    <Box key="tail" flexDirection="row" alignItems="center" gap="md" flexShrink={0}>
      {count === '' ? null : (
        <Text key="count" tabular size={SMALL_SIZE} color="inactive">
          {count}
        </Text>
      )}
      <Text tabular size={SMALL_SIZE} color="inactive">
        {elapsedText(task, opts.now, lang)}
      </Text>
      <Button key="collapse" label={opts.collapsed ? '▸' : '▾'} plain dimColor onPress={onCollapse} />
    </Box>
  )

  if (layout.wide) {
    return (
      <Box key="progress-row" flexDirection="row" alignItems="center" gap="md" paddingX={ROW_INSET}>
        <Box key="left" flexDirection="row" alignItems="center" gap="md" flexGrow={1} flexShrink={1} minWidth={0}>
          {dotTitleEl}
          {barEl}
          {stepEl}
        </Box>
        {tail}
      </Box>
    )
  }

  return (
    <Box key="progress-row" flexDirection="column" gap="xs" paddingX={ROW_INSET}>
      <Box flexDirection="row" alignItems="center" gap="md">
        <Box key="left" flexDirection="row" alignItems="center" gap="md" flexGrow={1} flexShrink={1} minWidth={0}>
          {dotTitleEl}
          {barEl}
        </Box>
        {tail}
      </Box>
      <Box flexDirection="row" alignItems="center" gap="md">
        {stepEl}
      </Box>
    </Box>
  )
}
