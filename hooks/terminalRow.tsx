import type { ElementTable, RenderElement } from 'claude-code'

import type { AgentRow, Task } from '../types'
import { clean, shortTitle } from './format'
import { displayWidth, worstElapsed, worstWord } from './i18n'
import type { Lang } from './i18n'
import { elapsedText, rowParts } from './rowText'
import { terminalBar } from './terminalBar'
import type { BarColor, Segment } from './terminalBar'

// Compact row of the terminal surface: mark · title · phased bar · counter+state · step · elapsed · ▸ · ✕.
// Pure: it only builds elements from the table it is given (no `$`, no I/O). Sizes are cells.

export type TerminalElements = Pick<ElementTable<'terminal'>, 'Box' | 'Text' | 'Button'>

export type TerminalRowOptions = {
  now: number
  /** Cells across the band (`bodyColumns`); 0 or less when unknown. */
  columns: number
  /** The one-line activity shown when there is no plan. */
  activity: string | null
  collapsed: boolean
  /** The expanded view is open: it lists the agents, so the row leaves its agents suffix out. */
  expanded?: boolean
  /** Language of the texts; English when left out. */
  lang?: Lang
  /** Shimmer frame counter; given only while the task runs and the shimmer is on. Never changes the layout. */
  frame?: number
  onCollapse?: () => void
  onClose?: () => void
}

export const MIN_BAR_CELLS = 10
export const MAX_BAR_CELLS = 30
const BAR_SHARE = 0.25
const DEFAULT_COLUMNS = 100
const TITLE_CELLS = 24
const MIN_STEP_CELLS = 10
const GAP = 1
const INDENT = 2

export type TerminalLayout = {
  /** One line when true; otherwise the status goes on a second line. */
  wide: boolean
  barWidth: number
  /** Whether the agents suffix has room. */
  showAgents: boolean
}

function noop(): void {
  // Wired up by the caller.
}

/** At most `max` cells: wide characters count two; a cut text ends in an ellipsis. */
function cut(text: string, max: number): string {
  if (displayWidth(text) <= max) return text
  let kept = ''
  let cells = 0
  for (const char of text) {
    const next = displayWidth(char)
    if (cells + next > max - 1) break
    kept += char
    cells += next
  }

  return `${kept}…`
}

type Mark = { char: string; color?: BarColor; dim?: boolean }

function markOf(task: Task): Mark {
  switch (task.status) {
    case 'done':
      return { char: '✓', color: 'success' }
    case 'error':
      return { char: '!', color: 'error' }
    case 'noPlan':
      return { char: '○', color: 'inactive' }
    case 'paused':
      return { char: '●', dim: true }
    case 'awaitingInput':
    case 'stalled':
      return { char: '●', color: 'warning' }
    default:
      return { char: '●', color: 'permission' }
  }
}

/**
 * Shape of a row `columns` cells wide. The bar width and one line or two depend on the width
 * only, never on the state or the title: one line when the bar at its minimum fits next to the
 * longest status word, a title at its cap and a minimum step title; the bar takes its share of
 * the width, at most what is left; the agents suffix appears only when it still fits.
 */
export function terminalLayout(task: Task, columns: number, title: string, agentsText = '', lang: Lang = 'en'): TerminalLayout {
  void task
  const tail = displayWidth(worstElapsed(lang)) + 4 // elapsed, two one-cell buttons and the gaps between them
  // One line: mark, title, bar, status word, step, tail: five gaps.
  const used = (titleCells: number): number => 1 + titleCells + displayWidth(worstWord(lang)) + MIN_STEP_CELLS + tail + GAP * 5
  // The room for the title is always its cap, whatever the title says: the activity strip becomes the
  // bar of a plan with another title, and the outer box (bar width, one or two lines) must not change.
  const room = columns - used(TITLE_CELLS)
  const barWidth = Math.max(MIN_BAR_CELLS, Math.min(MAX_BAR_CELLS, Math.round(columns * BAR_SHARE), room))
  // The agents suffix only adds text at the end of the line, so it may use the room the real title leaves.
  const roomForAgents = columns - used(Math.min(displayWidth(title), TITLE_CELLS))

  return { wide: room >= MIN_BAR_CELLS, barWidth, showAgents: agentsText !== '' && roomForAgents - barWidth >= displayWidth(agentsText) + GAP }
}

export function terminalRow(el: TerminalElements, task: Task, agents: AgentRow[], opts: TerminalRowOptions): RenderElement {
  const { Box, Text, Button } = el
  const onCollapse = opts.onCollapse ?? noop
  const onClose = opts.onClose ?? noop
  const columns = opts.columns > 0 ? opts.columns : DEFAULT_COLUMNS
  const lang = opts.lang ?? 'en'
  const title = cut(shortTitle(task.title), TITLE_CELLS)
  const shown = rowParts(task, agents, opts.activity, lang)
  const parts = opts.expanded === true ? { ...shown, agents: '' } : shown
  const layout = terminalLayout(task, columns, title, parts.agents, lang)
  const segments: Segment[] = terminalBar(task, { width: layout.barWidth, ...(opts.frame === undefined ? {} : { frame: opts.frame }) })
  const mark = markOf(task)

  const markEl = (
    <Box key="mark" flexShrink={0}>
      <Text {...(mark.color !== undefined ? { color: mark.color } : {})} dimColor={mark.dim === true} weight="bold">
        {mark.char}
      </Text>
    </Box>
  )
  const titleEl = (
    <Box key="title" flexShrink={0}>
      <Text weight="bold" wrap="truncate-end">
        {clean(title)}
      </Text>
    </Box>
  )
  const barEl = (
    <Box key="bar" flexShrink={0}>
      <Text wrap="clip">
        {segments.map((segment, i) => (
          <Text key={`b${i}`} {...(segment.color !== undefined ? { color: segment.color } : {})} dimColor={segment.dim === true} {...(segment.bright === true ? { weight: 'bold' as const } : {})}>
            {segment.text}
          </Text>
        ))}
      </Text>
    </Box>
  )
  // The title is already cut to TITLE_CELLS, so it never shrinks; direct children of the row: counter and state word never shrink, only the step title is cut.
  const fixedEl =
    parts.fixed === '' ? null : (
      <Box key="fixed" flexShrink={0}>
        <Text weight="bold">{parts.fixed}</Text>
      </Box>
    )
  const stepEl =
    parts.title === '' ? (
      <Box key="step" flexGrow={1} />
    ) : (
      <Box key="step" flexGrow={1} flexShrink={1} minWidth={0}>
        <Text wrap="truncate-end">{parts.title}</Text>
      </Box>
    )
  const agentsEl = layout.showAgents ? (
    <Box key="agents" flexShrink={0}>
      <Text weight="bold">{parts.agents}</Text>
    </Box>
  ) : null
  const tail = (
    <Box key="tail" flexDirection="row" gap={GAP} flexShrink={0}>
      <Text dimColor>{elapsedText(task, opts.now, lang)}</Text>
      <Button key="collapse" label={opts.collapsed ? '▸' : '▾'} plain dimColor onPress={onCollapse} />
      <Button key="close" label="✕" plain dimColor onPress={onClose} />
    </Box>
  )

  if (layout.wide) {
    return (
      <Box key="progress-row" flexDirection="row" gap={GAP}>
        {markEl}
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
    <Box key="progress-row" flexDirection="column">
      <Box flexDirection="row" gap={GAP}>
        {markEl}
        {titleEl}
        {barEl}
        <Box key="spacer" flexGrow={1} />
        {tail}
      </Box>
      <Box flexDirection="row" gap={GAP} paddingLeft={INDENT}>
        {fixedEl}
        {stepEl}
        {agentsEl}
      </Box>
    </Box>
  )
}
