import type { ElementTable, RenderElement } from 'claude-code'

import type { AgentRow, Task } from '../types'
import type { BarTheme } from './barSvg'
import { MESSAGES } from './i18n'
import type { Lang } from './i18n'
import { agentRows, expandedList } from './expandedData'
import type { AgentLine, ExpandedList, MarkKind, PhaseLine, StepLine } from './expandedData'
import { titleHitSvg, BAR_HEIGHT, ROW_INDENT, ROW_INSET } from './barSvg'
import { MARK_SIZE, markSvg, plusSvg } from './markSvg'
import { estimateWidth, GAP_DOT } from './rowText'
import type { BarColor } from './terminalBar'

// Expanded view under the compact row: the phase list (only the active phase open) and the
// agent rows. Pure: it only builds elements from the table it is given (no `$`, no I/O).
// Desktop: Box sizes are cells, so no Box gets a numeric width; only flex rules decide. Fixed
// texts (counts, durations, ↻N, "removed in revision") never shrink; only titles are cut.

export type ExpandedDesktopElements = Pick<ElementTable<'desktop'>, 'Box' | 'Text' | 'Svg'>
export type ExpandedTerminalElements = Pick<ElementTable<'terminal'>, 'Box' | 'Text'>

export type ExpandedOptions = {
  now: number
  /** The theme the SVG marks draw in; the desktop gives no theme to a render, so use 'auto'. */
  theme: BarTheme
  /** Language of the texts; English when left out. */
  lang?: Lang
  /** Width of the row in px (as the compact row gets it); decides which titles are cut and get a tooltip overlay. */
  rowWidth?: number
}

export type TerminalExpandedOptions = {
  now: number
  /** Language of the texts; English when left out. */
  lang?: Lang
}

const INDENT = ROW_INDENT

/** Pixels a Box cell stands for on the desktop. */
const PX_PER_CELL = 8
/** Same margin the compact row gives its title: the estimate runs a little wide of the real face. */
const TITLE_SLACK = 1.12
/** Without a row width a title longer than this many characters counts as cut. */
const FALLBACK_CHARS = 40

/**
 * The outline's depth of the unbound agent rows: one level under the last level of steps (the header is level 0, its steps
 * level 1, a phase's steps level 2), so each level's mark sits under the title of the level above it.
 */
const agentLevel = (list: ExpandedList): number => (list.phases.length > 0 ? 3 : list.steps.length > 0 ? 2 : 1)

/** Ids of the steps listed in the open phase: agents bound to them are drawn on their step row. */
function listedStepIds(list: ExpandedList): Set<string> {
  return new Set([...list.steps, ...list.phases.flatMap(phase => phase.steps)].map(step => step.id))
}

export function expandedView(el: ExpandedDesktopElements, task: Task, agents: AgentRow[], opts: ExpandedOptions): RenderElement {
  const { Box, Text, Svg } = el
  const lang = opts.lang ?? 'en'
  const words = MESSAGES[lang]
  const shown = expandedList(task, opts.now, agents, lang)
  const list = agentRows(agents, opts.now, listedStepIds(shown), lang)

  const markEl = (key: string, kind: MarkKind, faded: boolean, id: string): RenderElement => (
    <Box key={key} flexShrink={0}>
      <Svg source={markSvg(kind, { theme: opts.theme, idPrefix: id, faded })} alt={words.markAlt[kind]} width={MARK_SIZE} height={MARK_SIZE} />
    </Box>
  )
  const fixed = (key: string, text: string, dim: boolean): RenderElement | null =>
    text === '' ? null : (
      <Box key={key} flexShrink={0}>
        <Text tabular dimColor={dim} wrap="clip" maxLines={1}>
          {text}
        </Text>
      </Box>
    )
  const grow = (key: string): RenderElement => <Box key={key} flexGrow={1} />

  // Title column budget in px: the row's width minus insets, indent, mark and the fixed texts (all by the same estimator).
  // Cut titles get an invisible interactive SVG over them whose <title> is the full text (native tooltip).
  const fixedPx = (texts: string[]): number => texts.reduce((sum, text) => sum + (text === '' ? 0 : estimateWidth(text) + GAP_DOT), 0)
  const titleBudget = (levels: number, texts: string[], extra = 0): number =>
    opts.rowWidth === undefined
      ? estimateWidth('x'.repeat(FALLBACK_CHARS))
      : Math.max(1, opts.rowWidth - 2 * ROW_INSET * PX_PER_CELL - levels * INDENT * PX_PER_CELL - MARK_SIZE - GAP_DOT - extra - fixedPx(texts))
  const isCut = (title: string, budget: number): boolean =>
    opts.rowWidth === undefined ? [...title].length > FALLBACK_CHARS : estimateWidth(title) > budget * TITLE_SLACK
  const tipEl = (id: string, title: string, budget: number): RenderElement => (
    <Box key={`title-tip-${id}`} position="absolute" top={0} left={0}>
      <Svg isInteractive source={titleHitSvg(title, budget, BAR_HEIGHT)} alt={title} width={Math.max(1, Math.round(budget))} height={BAR_HEIGHT} />
    </Box>
  )

  const phaseRow = (phase: PhaseLine, i: number): RenderElement => (
    <Box key={`phase-${i}`} flexDirection="column" gap="xs" paddingLeft={INDENT}>
      <Box key="line" flexDirection="row" alignItems="center" gap="sm">
        {markEl('mark', phase.mark, false, `pp${i}`)}
        <Box key="title" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text weight="medium" wrap="truncate-end">
            {phase.title}
          </Text>
        </Box>
        {fixed('meta', phase.meta, true)}
      </Box>
      {phase.steps.map((step, j) => stepRow(step, `${i}-${j}`, 2))}
    </Box>
  )
  const stepRow = (step: StepLine, id: string, levels = 1): RenderElement => {
    const budget = titleBudget(levels, [step.retry, step.removed === '' ? '' : `· ${step.removed}`, step.agent, step.duration], step.added ? MARK_SIZE + GAP_DOT : 0)
    const cut = isCut(step.title, budget)

    return (
    <Box key={`step-${id}`} flexDirection="row" alignItems="center" gap="sm" paddingLeft={INDENT}>
      {markEl('mark', step.mark, step.faded, `ps${id.replace('-', 'x')}`)}
      <Box {...(cut ? { key: `title-${id}` } : {})} flexShrink={1} minWidth={0}>
        <Text dimColor={step.faded} wrap="truncate-end">
          {step.title}
        </Text>
        {cut ? tipEl(id, step.title, budget) : null}
      </Box>
      {step.added ? (
        <Box key="added" flexShrink={0}>
          <Svg source={plusSvg({ theme: opts.theme, idPrefix: `pl${id.replace('-', 'x')}` })} alt={words.addedAlt} width={MARK_SIZE} height={MARK_SIZE} />
        </Box>
      ) : null}
      {fixed('retry', step.retry, false)}
      {fixed('removed', step.removed === '' ? '' : `· ${step.removed}`, true)}
      {grow('grow')}
      {fixed('agent', step.agent, false)}
      {fixed('duration', step.duration, true)}
    </Box>
    )
  }
  const agentRow = (agent: AgentLine, i: number): RenderElement => {
    const budget = titleBudget(agentLevel(shown) + 0, [agent.info, agent.duration])
    const cut = isCut(agent.title, budget)

    return (
    <Box key={`agent-${i}`} flexDirection="row" alignItems="center" gap="sm">
      {markEl('mark', agent.mark, agent.finished, `pa${i}`)}
      <Box key={cut ? `title-a${i}` : 'title'} flexGrow={1} flexShrink={1} minWidth={0}>
        <Text dimColor={agent.finished} wrap="truncate-end">
          {agent.title}
        </Text>
        {cut ? tipEl(`a${i}`, agent.title, budget) : null}
      </Box>
      {fixed('info', agent.info, agent.finished)}
      {fixed('duration', agent.duration, true)}
    </Box>
    )
  }

  return (
    <Box key="progress-expanded" flexDirection="column" gap="sm" paddingX={ROW_INSET}>
      <Box key="phases" flexDirection="column" gap="xs">
        {shown.steps.map((step, j) => stepRow(step, `0-${j}`))}
        {shown.phases.map(phaseRow)}
      </Box>
      {list.rows.length === 0 ? null : (
        <Box key="agents" flexDirection="column" gap="xs" paddingLeft={agentLevel(shown) * INDENT}>
          {list.rows.map(agentRow)}
          {list.more === '' ? null : (
            <Box key="more" flexShrink={0} paddingLeft={INDENT}>
              <Text dimColor wrap="clip" maxLines={1}>
                {list.more}
              </Text>
            </Box>
          )}
        </Box>
      )}
    </Box>
  )
}

type TermMark = { char: string; color: BarColor }

const TERM_MARKS: Record<MarkKind, TermMark> = {
  done: { char: '✓', color: 'success' },
  active: { char: '●', color: 'permission' },
  pending: { char: '○', color: 'inactive' },
  error: { char: '!', color: 'error' },
  stopped: { char: '■', color: 'inactive' },
}

export function terminalExpandedView(el: ExpandedTerminalElements, task: Task, agents: AgentRow[], opts: TerminalExpandedOptions): RenderElement {
  const { Box, Text } = el
  const lang = opts.lang ?? 'en'
  const shown = expandedList(task, opts.now, agents, lang)
  const list = agentRows(agents, opts.now, listedStepIds(shown), lang)

  const markEl = (kind: MarkKind, dim: boolean): RenderElement => (
    <Box key="mark" flexShrink={0}>
      <Text color={TERM_MARKS[kind].color} dimColor={dim} weight="bold">
        {TERM_MARKS[kind].char}
      </Text>
    </Box>
  )
  const fixed = (key: string, text: string, dim: boolean): RenderElement | null =>
    text === '' ? null : (
      <Box key={key} flexShrink={0}>
        <Text dimColor={dim}>{text}</Text>
      </Box>
    )
  const grow = (key: string): RenderElement => <Box key={key} flexGrow={1} />

  const stepRow = (step: StepLine, id: string, indent = INDENT): RenderElement => (
    <Box key={`step-${id}`} flexDirection="row" gap={1} paddingLeft={indent}>
      {markEl(step.mark, step.faded)}
      <Box key="title" flexShrink={1} minWidth={0}>
        <Text dimColor={step.faded} wrap="truncate-end">
          {step.title}
        </Text>
      </Box>
      {step.added ? (
        <Box key="added" flexShrink={0}>
          <Text color="permission" weight="bold">
            +
          </Text>
        </Box>
      ) : null}
      {fixed('retry', step.retry, false)}
      {fixed('removed', step.removed === '' ? '' : `· ${step.removed}`, true)}
      {grow('grow')}
      {fixed('agent', step.agent, false)}
      {fixed('duration', step.duration, true)}
    </Box>
  )
  const phaseRow = (phase: PhaseLine, i: number): RenderElement => (
    <Box key={`phase-${i}`} flexDirection="column" paddingLeft={INDENT}>
      <Box key="line" flexDirection="row" gap={1}>
        {markEl(phase.mark, false)}
        <Box key="title" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text weight="bold" wrap="truncate-end">
            {phase.title}
          </Text>
        </Box>
        {fixed('meta', phase.meta, true)}
      </Box>
      {phase.steps.map((step, j) => stepRow(step, `${i}-${j}`))}
    </Box>
  )
  const agentRow = (agent: AgentLine, i: number): RenderElement => (
    <Box key={`agent-${i}`} flexDirection="row" gap={1}>
      {markEl(agent.mark, agent.finished)}
      <Box key="title" flexGrow={1} flexShrink={1} minWidth={0}>
        <Text dimColor={agent.finished} wrap="truncate-end">
          {agent.title}
        </Text>
      </Box>
      {fixed('info', agent.info, agent.finished)}
      {fixed('duration', agent.duration, true)}
    </Box>
  )

  return (
    <Box key="progress-expanded" flexDirection="column">
      {shown.steps.map((step, j) => stepRow(step, `0-${j}`))}
      {shown.phases.map(phaseRow)}
      {list.rows.length === 0 ? null : (
        <Box key="agents-gap" flexShrink={0}>
          <Text> </Text>
        </Box>
      )}
      {list.rows.length === 0 && list.more === '' ? null : (
        <Box key="agents" flexDirection="column" paddingLeft={agentLevel(shown) * INDENT}>
          {list.rows.map(agentRow)}
          {list.more === '' ? null : (
            <Box key="more" flexShrink={0} paddingLeft={INDENT}>
              <Text dimColor>{list.more}</Text>
            </Box>
          )}
        </Box>
      )}
    </Box>
  )
}
