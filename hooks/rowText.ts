import type { AgentRow, Task } from '../types'
import { agentsPart, counterText, statusParts, statusText } from './bridge'
import { clean, formatDuration } from './format'
import { displayWidth, worstElapsed, worstWord } from './i18n'
import type { Lang } from './i18n'

// Text parts of the compact row, kept apart from the JSX so they stay pure and easy to preview.

/** The accessible label of the bar: the counter, then what is happening (the counter is not written in the row). */
export function rowLabel(task: Task, agents: AgentRow[], activity: string | null, lang: Lang = 'en'): string {
  const parts: string[] = []
  if (task.status === 'noPlan') {
    if (activity !== null) parts.push(clean(activity))
  } else {
    parts.push(counterText(task, lang))
    const status = statusText(task, lang)
    if (status !== '') parts.push(clean(status))
  }
  const running = agentsPart(agents, lang)
  if (running !== '') parts.push(running)

  return parts.join(' · ')
}

export function elapsedText(task: Task, now: number, lang: Lang = 'en'): string {
  return formatDuration((task.endedAt ?? now) - task.startedAt, lang)
}

export type RowParts = {
  /** Status word, never cut ("Your turn ·", "Error ·", "Waiting for input"). Empty while running and without a plan. */
  fixed: string
  /** Step title, or the activity line without a plan: the only text that may be cut. */
  title: string
  /** "2 agents (Edit)" or empty; shown only when the row has room for it (see `showAgents`). */
  agents: string
}

export function rowParts(task: Task, agents: AgentRow[], activity: string | null, lang: Lang = 'en'): RowParts {
  const running = agentsPart(agents, lang)
  if (task.status === 'noPlan') return { fixed: '', title: activity === null ? '' : clean(activity), agents: running }
  const status = statusParts(task, lang)
  // Done writes nothing: the ✓ and the full green bar say it (the alt and summaryLine still say "Done").
  if (task.status === 'done') return { fixed: '', title: '', agents: running }

  return { fixed: status.word, title: clean(status.title), agents: running }
}

/** Rough text width in px for the 14px system-ui medium face; deliberately a little generous. East Asian wide characters count double. */
export function estimateWidth(text: string): number {
  return Math.ceil(displayWidth(text) * 8.4) + 6
}

export const MIN_BAR_WIDTH = 120
const MAX_BAR_WIDTH = 260
const BAR_SHARE = 0.3
const TITLE_CAP = 120
const GAP = 8
const DOT = 14
const BUTTONS = 44
const MIN_STEP_TITLE = 90

export type RowLayout = {
  /** One line when true; otherwise the status goes on a second line under the bar. */
  wide: boolean
  barWidth: number
  /** Width the task title may take before it is cut. */
  titleWidth: number
  /** Whether the agents suffix has room. */
  showAgents: boolean
}

/**
 * Widths for a row `rowWidth` px wide. The bar width and one line or two depend on the width only,
 * never on the state or the title: the row is one line when the bar at its minimum fits next to the
 * longest status word, a title at its cap and a minimum step title; the bar takes its share of the
 * width (at most what is left); the agents suffix appears only if it still fits.
 */
export function rowLayout(task: Task, parts: RowParts, now: number, rowWidth: number, taskTitle: string, lang: Lang = 'en'): RowLayout {
  void now
  void task
  // The longest status word and elapsed text of the language: the shape rules reserve room for them in every state.
  const wordWidth = estimateWidth(worstWord(lang))
  const elapsedWidth = estimateWidth(worstElapsed(lang))
  const used = (titleWidth: number): number => DOT + titleWidth + wordWidth + MIN_STEP_TITLE + elapsedWidth + BUTTONS + GAP * 5
  // The room for the title is always its cap, whatever the title says: the activity strip ("Oturum")
  // becomes the bar of a plan with another title, and the outer box (bar width, one or two lines)
  // must not change when it does. Children of the one-line row: dot, title, bar, status word, step, tail: five gaps.
  const room = rowWidth - used(TITLE_CAP)
  const wide = room >= MIN_BAR_WIDTH
  const barWidth = Math.max(MIN_BAR_WIDTH, Math.min(MAX_BAR_WIDTH, Math.round(rowWidth * BAR_SHARE), room))
  // The agents suffix only adds text at the end of the line, so it may use the room the real title leaves.
  const titleWidth = Math.min(estimateWidth(taskTitle), TITLE_CAP)
  const roomForAgents = rowWidth - used(titleWidth)
  const showAgents = parts.agents !== '' && roomForAgents - barWidth >= estimateWidth(parts.agents) + GAP

  return { wide, barWidth, titleWidth, showAgents }
}
