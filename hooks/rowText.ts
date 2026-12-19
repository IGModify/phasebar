import type { AgentRow, Task } from '../types'
import { agentsPart, isAgentStrip, counterText, statusParts, statusText } from './bridge'
import { barBoxWidth } from './barSvg'
import { activeStep, progress, waitingOnAgents, withAgentSegments } from './engine'
import { mainModelOf, runningAgentsText, runningCountText } from './expandedData'
import { clean, formatDuration, shortTitle } from './format'
import { displayWidth, MESSAGES, worstElapsed, worstWord } from './i18n'
import type { Lang } from './i18n'

// Text parts of the compact row, kept apart from the JSX so they stay pure and easy to preview.

/** The accessible label of the bar: the counter, then what is happening (the counter is not written in the row). */
export function rowLabel(task: Task, agents: AgentRow[], activity: string | null, lang: Lang = 'en'): string {
  const parts: string[] = []
  if (task.status === 'noPlan') {
    if (activity !== null) parts.push(clean(activity))
  } else {
    parts.push(counterText(withAgentSegments(task, agents), lang))
    const status = statusText(task, lang)
    if (status !== '') parts.push(clean(status))
  }
  const running = task.status === 'noPlan' && isAgentStrip(activity, agents, lang) ? '' : agentsPart(agents, lang)
  if (running !== '') parts.push(running)

  return parts.join(' · ')
}

/** "2/4": steps done over all steps. Empty without a plan and once the task is done (the green bar says it). */
export function stepCountText(task: Task): string {
  if (task.status === 'noPlan' || task.status === 'done') return ''
  const p = progress(task)

  return p.totalSteps === 0 ? '' : `${p.doneSteps}/${p.totalSteps}`
}

export function elapsedText(task: Task, now: number, lang: Lang = 'en'): string {
  return formatDuration((task.endedAt ?? now) - task.startedAt, lang)
}

/** Whether the no-plan strip stands for running work (a running subagent or main-session activity): blue; otherwise neutral gray. */
export function stripLive(task: Task, agents: AgentRow[], activity: string | null): boolean {
  return task.status === 'noPlan' && (agents.some(agent => agent.status === 'running') || (activity !== null && activity !== ''))
}

/** True when the main session itself works (an activity that is not just the running agents' text). */
export function mainWorking(activity: string | null, agents: AgentRow[], lang: Lang = 'en'): boolean {
  return activity !== null && clean(activity) !== '' && !isAgentStrip(activity, agents, lang)
}

/**
 * The row's title. The no-plan strip is named after what works: one running subagent gives its description, several
 * give the "N agents" text; the main session alone gives its current activity (the tool action); the session label only
 * when nothing is known (idle, or an agent without a description).
 */
export function rowTitle(task: Task, agents: AgentRow[], lang: Lang = 'en', activity: string | null = null): string {
  if (task.status !== 'noPlan') return shortTitle(task.title)
  const on = agents.filter(agent => agent.status === 'running')
  const only = on.length === 1 ? on[0] : undefined
  if (only !== undefined && clean(only.description) !== '') return clean(only.description)
  if (on.length > 1) return runningCountText(on, lang)
  if (on.length === 0 && mainWorking(activity, agents, lang)) return clean(activity ?? '')

  return shortTitle(task.title)
}

export type RowParts = {
  /** Status word, never cut ("Your turn ·", "Error ·", "Waiting for input"). Empty while running and without a plan. */
  fixed: string
  /** Step title, or the activity line without a plan: the only text that may be cut. */
  title: string
  /** "2 agents (Edit)" or empty; shown only when the row has room for it (see `showAgents`). */
  agents: string
}

function agentText(on: AgentRow[], agents: AgentRow[], lang: Lang): string {
  const only = on.length === 1 ? on[0] : undefined

  return only !== undefined && only.description !== '' ? only.description : runningAgentsText(agents, lang) || agentsPart(agents, lang)
}

/**
 * What the collapsed row writes right of the bar: the short state word only ("Your turn", "Error", "Waiting for input",
 * "Stopped"), without the " ·" that joined it to a step title. The step title, the agent text and the model are left to the
 * expanded view and the tooltips, so the title keeps that width.
 */
export function stateLabel(parts: RowParts): RowParts {
  return { fixed: parts.fixed.replace(/\s*·$/, ''), title: '', agents: '' }
}

export function rowParts(task: Task, agents: AgentRow[], activity: string | null, lang: Lang = 'en', agentsListed = false): RowParts {
  // A strip that already names the running agents does not repeat them as a suffix.
  const running = task.status === 'noPlan' && isAgentStrip(activity, agents, lang) ? '' : agentsPart(agents, lang)
  if (task.status === 'noPlan') {
    // The strip's title already says "N agents"; the text keeps the detail (tool) only.
    const on = agents.filter(agent => agent.status === 'running')
    const detail = on.length > 1 && isAgentStrip(activity, agents, lang) ? [...on].sort((x, y) => y.startedAt - x.startedAt)[0]?.currentTool : undefined
    // The main session alone: the title already is its activity, the detail does not repeat it.
    if (on.length === 0 && mainWorking(activity, agents, lang)) return { fixed: '', title: '', agents: running }

    return { fixed: '', title: activity === null ? '' : on.length > 1 && isAgentStrip(activity, agents, lang) ? clean(detail ?? '') : clean(activity), agents: running }
  }
  const status = statusParts(task, lang)
  // Done writes nothing: the ✓ and the full green bar say it (the alt and summaryLine still say "Done").
  if (task.status === 'done') return { fixed: '', title: '', agents: running }

  // An agent is running: the step text names it, not the list's current/next step (the live work is the agent).
  // Not when every running agent is bound to the active step (its title is the same thing) or the status has no step text
  // (waiting for input, paused). Status words keep their prefix. One agent: its description; several: "N agents · tool".
  const on = agents.filter(agent => agent.status === 'running')
  const stepId = activeStep(task)?.id
  const sameWork = stepId !== undefined && on.every(agent => agent.stepId === stepId)
  const word = status.word === '' || status.word.endsWith('·') ? status.word : `${status.word} ·`
  if (waitingOnAgents(task, agents) && (task.status === 'running' || task.status === 'yourTurn')) {
    return { fixed: word, title: clean(agentText(on, agents, lang)), agents: '' }
  }
  // `agentsListed`: the expanded view lists the agents, so the row keeps the step title.
  if (on.length > 0 && !sameWork && !agentsListed && (task.status === 'running' || task.status === 'error')) {
    return { fixed: word, title: clean(agentText(on, agents, lang)), agents: '' }
  }

  // No agent runs: the main session works the active step, so its model takes the suffix's place.
  const model = running === '' && (task.status === 'running') ? mainModelOf(activeStep(task)) : ''

  return { fixed: status.word, title: clean(status.title), agents: running === '' ? model : running }
}

/** Rough text width in px for the 14px system-ui medium face; a little generous. East Asian wide characters count double. */
export function estimateWidth(text: string): number {
  return Math.ceil(displayWidth(text) * 7.6) + 6
}

export const MIN_BAR_WIDTH = 120
const MAX_BAR_WIDTH = 260
const BAR_SHARE = 0.3
const TITLE_CAP = 100
/** One scale on the 8 px grid: 8 between the dot and the title, 12 between everything else (also inside the right cluster). */
export const GAP_DOT = 8
export const GAP = 12
const DOT = 14
/** The toggle button (16) and the gap before it. */
const BUTTONS = 28
/** Least room the step text keeps when the title and the step text compete (px). */
export const MIN_STEP_PX = 80
/** Least room the title keeps when the step text takes the rest (px). */
const MIN_TITLE_PX = 48

/**
 * Splits `free` between the title and the step text. Both at their natural width when they fit. Otherwise the
 * title takes everything the step text's minimum leaves (at most its natural width, at least `titleMin`) and the
 * step text gets the remainder, which is where the ellipsis comes. Units are the caller's (px or cells).
 */
export function shareWidth(free: number, titleNat: number, stepNat: number, stepMin: number, titleMin: number): { title: number; step: number } {
  if (titleNat + stepNat <= free) return { title: titleNat, step: stepNat }
  const reserve = Math.min(stepNat, stepMin)
  const title = Math.min(titleNat, Math.max(free - reserve, Math.min(titleMin, titleNat)))
  const step = Math.max(Math.min(stepNat, free - title), 0)

  return { title, step }
}

/** `text` cut to at most `px` px by `estimateWidth`, ending in an ellipsis when something was dropped. */
export function cutToWidth(text: string, px: number): string {
  if (text === '' || estimateWidth(text) <= px) return text
  let kept = ''
  for (const char of text) {
    if (estimateWidth(`${kept}${char}…`) > px) break
    kept += char
  }

  return `${kept.trimEnd()}…`
}

export type RowLayout = {
  /** One line when true; otherwise the status goes on a second line under the bar. */
  wide: boolean
  /** The most room the bar may take (a share of the width); the same in every state. */
  barWidth: number
  /** The bar's real box: the span of its segments (or of the no-plan strip). The step text follows right after it. */
  barBox: number
  /** Width the task title may take before it is cut (px, by `estimateWidth`). */
  titleWidth: number
  /** Width the step text may take before it is cut. */
  stepWidth: number
  /** Whether the agents suffix has room. */
  showAgents: boolean
}

/**
 * Widths for a row `rowWidth` px wide. One line or two and the bar's maximum depend on the width only,
 * never on the state or the title: the row is one line when the bar at its minimum fits next to the
 * longest status word, a title at its cap and a minimum step title; the bar may take its share of the
 * width (at most what is left). The bar's box is then only as wide as it draws (`barBox`), and what the bar
 * does not use goes to the text: the title first at its natural width; when title and step text do not both
 * fit, the title takes all that is left after the fixed parts and a minimum for the step text, which gets the
 * remainder. The agents suffix appears only if it still fits.
 */
export function rowLayout(task: Task, parts: RowParts, now: number, rowWidth: number, taskTitle: string, lang: Lang = 'en', barTask: Task = task): RowLayout {
  // The longest status word and elapsed text of the language: the shape rules reserve room for them in every state.
  const wordWidth = estimateWidth(worstWord(lang))
  const elapsedWidth = estimateWidth(worstElapsed(lang))
  const used = (titleWidth: number): number => DOT + GAP_DOT + titleWidth + wordWidth + elapsedWidth + BUTTONS + GAP * 3
  // The room for the title is always its cap, whatever the title says: the activity strip ("Oturum")
  // becomes the bar of a plan with another title, and the outer shape (bar maximum, one or two lines)
  // must not change when it does. Children of the one-line row: dot, title, bar, state word, tail: four gaps; the row writes no step text, so the title takes all the room the rest leaves.
  const room = rowWidth - used(TITLE_CAP)
  const wide = room >= MIN_BAR_WIDTH
  const barWidth = Math.max(MIN_BAR_WIDTH, Math.min(MAX_BAR_WIDTH, Math.round(rowWidth * BAR_SHARE), room))
  // `barTask`: what the bar draws (the strip's agent segments); the count and the time still read `task`.
  const barBox = barBoxWidth(barTask, barWidth)
  const count = stepCountText(task)
  // The shared shape above reserves the worst elapsed text; the text budget only needs the real one.
  const tailWidth = (count === '' ? 0 : estimateWidth(count) + GAP) + estimateWidth(elapsedText(task, now, lang)) + BUTTONS
  const fixedWidth = parts.fixed === '' ? 0 : estimateWidth(parts.fixed)
  const titleNat = estimateWidth(taskTitle)
  const stepNat = parts.title === '' ? 0 : estimateWidth(parts.title)
  const agentsWidth = parts.agents === '' ? 0 : estimateWidth(parts.agents) + GAP
  let titleWidth: number
  let stepWidth: number
  let showAgents: boolean
  if (wide) {
    // dot 8 title 12 bar [12 status word and step text, one run] (the room up to) 12 right cluster. No step text, no gap for it.
    const free = rowWidth - (DOT + GAP_DOT + GAP + barBox + (parts.fixed === '' && stepNat === 0 ? 0 : GAP) + fixedWidth + GAP + tailWidth)
    const share = shareWidth(free, titleNat, stepNat, MIN_STEP_PX, MIN_TITLE_PX)
    titleWidth = share.title
    stepWidth = share.step
    showAgents = parts.agents !== '' && free - titleWidth - stepWidth >= agentsWidth
  } else {
    // Line one: dot 8 title 12 bar (room) 12 right cluster. Line two: status word and step text, agents.
    titleWidth = Math.min(titleNat, Math.max(rowWidth - (DOT + GAP_DOT + GAP + barBox + GAP + tailWidth), MIN_TITLE_PX))
    const second = rowWidth - fixedWidth
    stepWidth = Math.min(stepNat, Math.max(second, 0))
    showAgents = parts.agents !== '' && second - stepWidth >= agentsWidth
  }

  return { wide, barWidth, barBox, titleWidth, stepWidth, showAgents }
}
