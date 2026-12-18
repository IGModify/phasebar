import type { ElementTable, RenderElement } from 'claude-code'

import type { AgentRow, Task } from '../types'
import { barSvg, statusDotSvg, STATUS_DOT_SIZE } from './barSvg'
import type { BarTheme } from './barSvg'
import { counterText } from './bridge'
import { shortTitle } from './format'
import type { Lang } from './i18n'
import { MESSAGES } from './i18n'
import { elapsedText, rowLabel, rowLayout, rowParts } from './rowText'

// Compact row of the desktop surface: dot · title · phased bar · label · elapsed · buttons.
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

function noop(): void {
  // Wired up in a later step.
}

export function compactRow(el: RowElements, task: Task, agents: AgentRow[], opts: RowOptions): RenderElement {
  const { Box, Text, Button, Svg } = el
  const onCollapse = opts.onCollapse ?? noop
  const onClose = opts.onClose ?? noop
  const lang = opts.lang ?? 'en'
  const title = shortTitle(task.title)
  const shown = rowParts(task, agents, opts.activity, lang)
  const parts = opts.expanded === true ? { ...shown, agents: '' } : shown
  const layout = rowLayout(task, parts, opts.now, opts.rowWidth, title, lang)
  const alt = rowLabel(task, agents, opts.activity, lang)
  const bar = barSvg(task, { width: layout.barWidth, theme: opts.theme, shimmer: opts.shimmer, now: opts.now, lang, ...(task.status === 'noPlan' ? {} : { title: counterText(task, lang) }) })
  const dot = statusDotSvg(task, { theme: opts.theme, now: opts.now })

  const dotEl = (
    <Box flexShrink={0}>
      <Svg isInteractive source={dot} alt={dotAlt(task, lang)} width={STATUS_DOT_SIZE} height={STATUS_DOT_SIZE} />
    </Box>
  )
  // Box sizes are cells on the desktop, so no Box gets a numeric width: only flex rules decide.
  const titleEl = (
    <Box flexShrink={1} minWidth={0}>
      <Text weight="medium" wrap="truncate-end">
        {title}
      </Text>
    </Box>
  )
  const barEl = (
    <Box flexShrink={0}>
      <Svg isInteractive source={bar} alt={alt || counterText(task, lang)} width={layout.barWidth} height={12} />
    </Box>
  )
  // Direct children of the row: counter and state word never shrink, only the step title is cut.
  const fixedEl =
    parts.fixed === '' ? null : (
      <Box key="fixed" flexShrink={0}>
        <Text weight="medium" tabular wrap="clip" maxLines={1}>
          {parts.fixed}
        </Text>
      </Box>
    )
  const stepEl =
    parts.title === '' ? (
      <Box key="step" flexGrow={1} />
    ) : (
      <Box key="step" flexGrow={1} flexShrink={1} minWidth={0}>
        <Text weight="medium" wrap="truncate-end">
          {parts.title}
        </Text>
      </Box>
    )
  const agentsEl = layout.showAgents ? (
    <Box key="agents" flexShrink={0}>
      <Text weight="medium" wrap="clip" maxLines={1}>
        {parts.agents}
      </Text>
    </Box>
  ) : null
  const tail = (
    <Box key="tail" flexDirection="row" alignItems="center" gap="sm" flexShrink={0}>
      <Text tabular dimColor>
        {elapsedText(task, opts.now, lang)}
      </Text>
      <Button key="collapse" label={opts.collapsed ? '▸' : '▾'} plain dimColor onPress={onCollapse} />
      <Button key="close" label="✕" plain dimColor onPress={onClose} />
    </Box>
  )

  if (layout.wide) {
    return (
      <Box key="progress-row" flexDirection="row" alignItems="center" gap="sm">
        {dotEl}
        {titleEl}
        {barEl}
        {fixedEl}
        {stepEl}
        {agentsEl}
        {tail}
      </Box>
    )
  }

  return (
    <Box key="progress-row" flexDirection="column" gap="xs">
      <Box flexDirection="row" alignItems="center" gap="sm">
        {dotEl}
        {titleEl}
        {barEl}
        <Box flexGrow={1} />
        {tail}
      </Box>
      <Box flexDirection="row" alignItems="center" gap="sm">
        {fixedEl}
        {stepEl}
        {agentsEl}
      </Box>
    </Box>
  )
}
