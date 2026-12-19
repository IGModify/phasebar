import type { ElementTable, RenderElement } from 'claude-code'

import type { AgentRow, Task } from '../types'
import { withAgentSegments } from './engine'
import { stripBarTask } from './expandedData'
import { clean } from './format'
import { displayWidth, worstElapsed, worstWord } from './i18n'
import type { Lang } from './i18n'
import { elapsedText, mainWorking, rowParts, rowTitle, shareWidth, stepCountText, stripLive } from './rowText'
import { segmentsWidth, terminalBar } from './terminalBar'
import type { BarColor, Segment } from './terminalBar'

// Compact row of the terminal surface: mark · title · step segments · state · step · count · elapsed · ▸ · ✕.
// The bar's box is as wide as its cells (no padding), so the step text follows right behind it; the title keeps its room first.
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
  /** Pulse frame counter; given only while the task runs and the shimmer is on. Never changes the layout. */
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
const MIN_TITLE_CELLS = 8
const GAP = 1
const INDENT = 2

export type TerminalLayout = {
  /** One line when true; otherwise the status goes on a second line. */
  wide: boolean
  /** The most room the bar may take; the same in every state. */
  barWidth: number
  /** Cells the bar really takes (its steps, or the strip); the step text follows right after. */
  barSpan: number
  /** Cells the task title may take before it is cut. */
  titleCells: number
  /** Cells the step text may take before it is cut. */
  stepCells: number
  /** Whether the agents suffix has room. */
  showAgents: boolean
}

/** The status word takes the state's theme colour; the others stay in the default colour. */
const WORD_COLOR: Partial<Record<Task['status'], BarColor>> = { yourTurn: 'warning', awaitingInput: 'warning', stalled: 'warning', error: 'error', paused: 'inactive' }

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

function markOf(task: Task, live = false): Mark {
  switch (task.status) {
    case 'done':
      return { char: '✓', color: 'success' }
    case 'error':
      return { char: '!', color: 'error' }
    case 'noPlan':
      return live ? { char: '●', color: 'permission' } : { char: '○', color: 'inactive' }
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
 * Shape of a row `columns` cells wide. The bar's maximum and one line or two depend on the width
 * only, never on the state or the title: one line when the bar at its minimum fits next to the
 * longest status word, a title at its cap and a minimum step title; the bar may take its share of
 * the width, at most what is left. The bar then takes only the cells it draws (`barSpan`) and the
 * rest goes to the text: the title at its natural length first; when title and step text do not both fit,
 * the title takes what is left after the fixed parts and a minimum step text, the step text the remainder.
 * The agents suffix appears only when it still fits.
 */
export function terminalLayout(task: Task, columns: number, title: string, agentsText = '', lang: Lang = 'en', texts: { fixed: string; step: string; elapsed?: string } = { fixed: '', step: '' }, barTask: (width: number) => Task = () => task): TerminalLayout {
  const tail = displayWidth(worstElapsed(lang)) + 4 // elapsed, two one-cell buttons and the gaps between them
  // One line: mark, title, bar, status word, step, tail: five gaps. The step count takes its room from the step title, which is the part that shrinks.
  const used = (titleCells: number): number => 1 + titleCells + displayWidth(worstWord(lang)) + MIN_STEP_CELLS + tail + GAP * 5
  // The room for the title is always its cap, whatever the title says: the activity strip becomes the
  // bar of a plan with another title, and the outer box (bar width, one or two lines) must not change.
  const room = columns - used(TITLE_CELLS)
  const barWidth = Math.max(MIN_BAR_CELLS, Math.min(MAX_BAR_CELLS, Math.round(columns * BAR_SHARE), room))
  // The agents suffix only adds text at the end of the line, so it may use the room the real title leaves.
  const wide = room >= MIN_BAR_CELLS
  // `barTask`: what the bar draws (the strip's agent segments); the count and the time still read `task`.
  const barSpan = segmentsWidth(terminalBar(barTask(barWidth), { width: barWidth }))
  const count = stepCountText(task)
  // The shared shape above reserves the worst elapsed text; the text budget only needs the real one.
  const tailCells = (count === '' ? 0 : displayWidth(count) + GAP) + (texts.elapsed === undefined ? tail : displayWidth(texts.elapsed) + 4)
  const fixedCells = displayWidth(texts.fixed)
  const titleNat = displayWidth(title)
  const stepNat = displayWidth(texts.step)
  const agentsCells = agentsText === '' ? 0 : displayWidth(agentsText) + GAP
  let titleCells: number
  let stepCells: number
  let showAgents: boolean
  if (wide) {
    // mark, title, bar, [state], [step], right cluster: one blank between neighbours, none for a missing part.
    const free = columns - (1 + barSpan + fixedCells + tailCells + GAP * (3 + (texts.fixed === '' ? 0 : 1) + (stepNat === 0 ? 0 : 1)))
    const share = shareWidth(free, titleNat, stepNat, MIN_STEP_CELLS, MIN_TITLE_CELLS)
    titleCells = share.title
    stepCells = share.step
    showAgents = agentsText !== '' && free - titleCells - stepCells >= agentsCells
  } else {
    // Line one: mark, title, bar, right cluster. Line two: indent, state, step, agents.
    titleCells = Math.min(titleNat, Math.max(columns - (1 + barSpan + tailCells + GAP * 3), MIN_TITLE_CELLS))
    const second = columns - INDENT - fixedCells - (texts.fixed === '' ? 0 : GAP)
    stepCells = Math.min(stepNat, Math.max(second, 0))
    showAgents = agentsText !== '' && second - stepCells >= agentsCells
  }

  return { wide, barWidth, barSpan, titleCells, stepCells, showAgents }
}

export function terminalRow(el: TerminalElements, task: Task, agents: AgentRow[], opts: TerminalRowOptions): RenderElement {
  const { Box, Text, Button } = el
  const onCollapse = opts.onCollapse ?? noop
  const onClose = opts.onClose ?? noop
  const columns = opts.columns > 0 ? opts.columns : DEFAULT_COLUMNS
  const lang = opts.lang ?? 'en'
  const fullTitle = rowTitle(task, agents, lang, opts.activity)
  const live = stripLive(task, agents, opts.activity)
  const shown = rowParts(task, agents, opts.activity, lang, opts.expanded === true)
  const parts = opts.expanded === true ? { ...shown, agents: '' } : shown
  // The bar and the n/m count also draw the unbound agents of the task as segments.
  const drawn = withAgentSegments(task, agents)
  // The strip's bar: one segment per agent row of the expanded list (a plain task: the same as `drawn`).
  const barTask = (width: number): Task => stripBarTask(task, agents, width, mainWorking(opts.activity, agents, lang))
  const layout = terminalLayout(drawn, columns, fullTitle, parts.agents, lang, { fixed: parts.fixed, step: parts.title, elapsed: elapsedText(task, opts.now, lang) }, barTask)
  const title = cut(fullTitle, layout.titleCells)
  const stepText = cut(parts.title, layout.stepCells)
  const segments: Segment[] = terminalBar(task.status === 'noPlan' ? barTask(layout.barWidth) : drawn, { width: layout.barWidth, ...(live ? { live } : {}), ...(opts.frame === undefined ? {} : { frame: opts.frame }) })
  const mark = markOf(task, live)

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
          <Text key={`b${i}`} {...(segment.color !== undefined ? { color: segment.color } : {})} dimColor={segment.dim === true}>
            {segment.text}
          </Text>
        ))}
      </Text>
    </Box>
  )
  // The title is already cut to its cells, so it never shrinks; direct children of the row: counter and state word never shrink, only the step title is cut.
  const fixedEl =
    parts.fixed === '' ? null : (
      <Box key="fixed" flexShrink={0}>
        <Text weight="bold" {...(WORD_COLOR[task.status] === undefined ? {} : { color: WORD_COLOR[task.status] })}>
          {parts.fixed}
        </Text>
      </Box>
    )
  // Title bold (primary), step text plain (secondary), count and time dim (tertiary).
  const stepEl =
    parts.title === '' ? null : (
      <Box key="step" flexShrink={0}>
        <Text wrap="truncate-end">{stepText}</Text>
      </Box>
    )
  const agentsEl = layout.showAgents ? (
    <Box key="agents" flexShrink={0}>
      <Text>{parts.agents}</Text>
    </Box>
  ) : null
  const count = stepCountText(drawn)
  const tail = (
    <Box key="tail" flexDirection="row" gap={GAP} flexShrink={0}>
      {count === '' ? null : <Text key="count" dimColor>{count}</Text>}
      <Text dimColor>{elapsedText(task, opts.now, lang)}</Text>
      <Button key="collapse" label={opts.collapsed ? '▸' : '▾'} plain dimColor onPress={onCollapse} />
      <Button key="close" label="✕" plain dimColor onPress={onClose} />
    </Box>
  )

  if (layout.wide) {
    return (
      <Box key="progress-row" flexDirection="row" gap={GAP}>
        <Box key="left" flexDirection="row" gap={GAP} flexGrow={1} flexShrink={1} minWidth={0}>
          {markEl}
          {titleEl}
          {barEl}
          {fixedEl}
          {stepEl}
          {agentsEl}
        </Box>
        {tail}
      </Box>
    )
  }
  return (
    <Box key="progress-row" flexDirection="column">
      <Box flexDirection="row" gap={GAP}>
        <Box key="left" flexDirection="row" gap={GAP} flexGrow={1} flexShrink={1} minWidth={0}>
          {markEl}
          {titleEl}
          {barEl}
        </Box>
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
