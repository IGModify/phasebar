import type { ElementTable, RenderElement } from 'claude-code'

import type { AgentRow, Task } from '../types'
import { barSvg, statusDotSvg, STATUS_DOT_SIZE } from './barSvg'
import type { BarTheme } from './barSvg'
import { counterText } from './bridge'
import { withAgentSegments } from './engine'
import { stripBarTask } from './expandedData'
import type { Lang } from './i18n'
import { MESSAGES } from './i18n'
import { cutToWidth, elapsedText, rowLabel, rowLayout, mainWorking, rowParts, rowTitle, stepCountText, stripLive } from './rowText'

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
  onClose?: () => void
}

/** What the status dot says to a screen reader. */
function dotAlt(task: Task, lang: Lang): string {
  const words = MESSAGES[lang]
  switch (task.status) {
    case 'noPlan':
      return words.session
    case 'running':
      return words.markAlt.active
    case 'stalled':
      return words.stalled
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
  stalled: 'warning',
  error: 'error',
  paused: 'inactive',
}

function noop(): void {
  // Wired up in a later step.
}

export function compactRow(el: RowElements, task: Task, agents: AgentRow[], opts: RowOptions): RenderElement {
  const { Box, Text, Button, Svg } = el
  const onCollapse = opts.onCollapse ?? noop
  const onClose = opts.onClose ?? noop
  const lang = opts.lang ?? 'en'
  const fullTitle = rowTitle(task, agents, lang, opts.activity)
  const live = stripLive(task, agents, opts.activity)
  const shown = rowParts(task, agents, opts.activity, lang, opts.expanded === true)
  const parts = opts.expanded === true ? { ...shown, agents: '' } : shown
  // The bar and the n/m count also draw the unbound agents of the task as segments.
  const drawn = withAgentSegments(task, agents)
  // The strip's bar: one segment per agent row of the expanded list (a plain task: the same as `drawn`).
  const barTask = task.status === 'noPlan' ? stripBarTask(task, agents, undefined, mainWorking(opts.activity, agents, lang)) : drawn
  const layout = rowLayout(drawn, parts, opts.now, opts.rowWidth, fullTitle, lang, barTask)
  const title = cutToWidth(fullTitle, layout.titleWidth)
  const stepText = cutToWidth(parts.title, layout.stepWidth)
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
      <Box flexShrink={1} minWidth={0}>
        <Text weight="semibold" wrap="truncate-end">
          {title}
        </Text>
      </Box>
    </Box>
  )
  const barEl = (
    <Box key="bar" flexShrink={0}>
      <Svg isInteractive source={bar} alt={alt || counterText(drawn, lang)} width={layout.barBox} height={12} />
    </Box>
  )
  // The status word may take the state's colour; the rest of the run is secondary. One run, one box, no gap inside.
  const wordColor = STATE_COLOR[task.status]
  const stepEl =
    parts.fixed === '' && stepText === '' ? null : (
      <Box key="step" flexShrink={4} minWidth={0}>
        <Text weight="regular" dimColor wrap="truncate-end">
          {parts.fixed === '' ? null : (
            <Text key="word" weight="medium" dimColor={false} {...(wordColor === undefined ? {} : { color: wordColor })}>
              {stepText === '' ? parts.fixed : `${parts.fixed} `}
            </Text>
          )}
          {stepText}
        </Text>
      </Box>
    )
  const agentsEl = layout.showAgents ? (
    <Box key="agents" flexShrink={0}>
      <Text weight="regular" dimColor wrap="clip" maxLines={1}>
        {parts.agents}
      </Text>
    </Box>
  ) : null
  const count = stepCountText(drawn)
  const tail = (
    <Box key="tail" flexDirection="row" alignItems="center" gap="md" flexShrink={0}>
      {count === '' ? null : (
        <Text key="count" tabular color="inactive">
          {count}
        </Text>
      )}
      <Text tabular color="inactive">
        {elapsedText(task, opts.now, lang)}
      </Text>
      <Button key="collapse" label={opts.collapsed ? '▸' : '▾'} plain dimColor onPress={onCollapse} />
      <Button key="close" label="✕" plain dimColor onPress={onClose} />
    </Box>
  )

  if (layout.wide) {
    return (
      <Box key="progress-row" flexDirection="row" alignItems="center" gap="md">
        <Box key="left" flexDirection="row" alignItems="center" gap="md" flexGrow={1} flexShrink={1} minWidth={0}>
          {dotTitleEl}
          {barEl}
          {stepEl}
          {agentsEl}
        </Box>
        {tail}
      </Box>
    )
  }

  return (
    <Box key="progress-row" flexDirection="column" gap="xs">
      <Box flexDirection="row" alignItems="center" gap="md">
        <Box key="left" flexDirection="row" alignItems="center" gap="md" flexGrow={1} flexShrink={1} minWidth={0}>
          {dotTitleEl}
          {barEl}
        </Box>
        {tail}
      </Box>
      <Box flexDirection="row" alignItems="center" gap="md">
        {stepEl}
        {agentsEl}
      </Box>
    </Box>
  )
}
