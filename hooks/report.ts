import type { ModelAction } from './engine'
import type { ParsedPlan } from './plan'

// Layer 2 (model reporting), pure part: what the `progress` tool looks like to the model and how its
// input is read. No `$`, no I/O: the hook layer (register.tsx) registers the tool and runs the calls.

/** The tool's short name; the model sees it as `mcp__phasebar__progress`. */
export const TOOL_NAME = 'progress'
export const TOOL_FULL_NAME = 'mcp__phasebar__progress'
export const SECTION_ID = 'phasebar:report'

/** One short sentence: every extra word is paid for on every turn while reporting is on. */
export const TOOL_DESCRIPTION =
  'Progress bar: create {title, phases:[{title, steps[]}]}; then {next:true}, {step, status:active|done|failed} or {done:true}.'

export const TOOL_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    phases: {
      type: 'array',
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, steps: { type: 'array', items: { type: 'string' } } },
        required: ['title', 'steps'],
      },
    },
    next: { type: 'boolean' },
    step: { type: ['string', 'integer'] },
    status: { enum: ['active', 'done', 'failed'] },
    done: { type: 'boolean' },
  },
} as const

/** English: fewer tokens than Turkish and the clearest to the model. Two sentences, added only while reporting is on. */
export const RULE_TEXT =
  "For multi-step work, call progress once with a title and phases of steps, then progress {next:true} as each step finishes. If a step fails, call progress {step, status:'failed'}."

const MAX_PHASES = 20
const MAX_STEPS = 60
const MAX_TEXT = 120
const MAX_TITLE_WORDS = 4
// Control characters (C0, DEL, C1) never reach the bar.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]+/g

export type ReportCall = { kind: 'create'; plan: ParsedPlan } | { kind: 'act'; action: ModelAction }
export type ReportParse = { ok: true; call: ReportCall } | { ok: false; error: string }

const bad = (error: string): ReportParse => ({ ok: false, error: `error: ${error}` })

function clean(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()

  return text === '' ? null : text.slice(0, MAX_TEXT)
}

function parseCreate(input: Record<string, unknown>): ReportParse {
  const title = clean(input['title'])
  if (title === null) return bad('title missing')
  const rawPhases = input['phases']
  if (!Array.isArray(rawPhases) || rawPhases.length === 0) return bad('phases must be a non-empty list')
  if (rawPhases.length > MAX_PHASES) return bad(`at most ${MAX_PHASES} phases`)
  let total = 0
  const phases: ParsedPlan['phases'] = []
  for (const raw of rawPhases as unknown[]) {
    const phase = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null
    const phaseTitle = phase === null ? null : clean(phase['title'])
    const rawSteps = phase === null ? null : phase['steps']
    if (phaseTitle === null || !Array.isArray(rawSteps) || rawSteps.length === 0) return bad('each phase needs title and steps')
    const steps: ParsedPlan['phases'][number]['steps'] = []
    for (const rawStep of rawSteps as unknown[]) {
      const stepTitle = clean(rawStep)
      if (stepTitle === null) return bad('steps must be non-empty strings')
      steps.push({ id: `p${phases.length}s${steps.length}`, title: stepTitle })
    }
    total += steps.length
    if (total > MAX_STEPS) return bad(`at most ${MAX_STEPS} steps`)
    phases.push({ title: phaseTitle, steps })
  }

  return { ok: true, call: { kind: 'create', plan: { title: title.split(' ').slice(0, MAX_TITLE_WORDS).join(' '), fullTitle: title, phases } } }
}

/** Reads the tool's input. Never throws: anything unusable becomes a one-line error for the model. */
export function parseReport(input: unknown): ReportParse {
  if (typeof input !== 'object' || input === null) return bad('input must be an object')
  const rec = input as Record<string, unknown>
  if (rec['phases'] !== undefined) return parseCreate(rec)
  if (rec['next'] === true) return { ok: true, call: { kind: 'act', action: { kind: 'next' } } }
  if (rec['done'] === true) return { ok: true, call: { kind: 'act', action: { kind: 'finish' } } }
  const step = rec['step']
  const status = rec['status']
  if (step === undefined) return bad('use phases, next, step+status or done')
  if (status !== 'active' && status !== 'done' && status !== 'failed') return bad('status must be active, done or failed')
  if (typeof step === 'number' && Number.isInteger(step)) return { ok: true, call: { kind: 'act', action: { kind: 'set', step, status } } }
  const ref = clean(step)
  if (ref === null) return bad('step must be a title or number')

  return { ok: true, call: { kind: 'act', action: { kind: 'set', step: ref, status } } }
}
