import type { Lang } from './i18n'
import { LOCALE, MESSAGES } from './i18n'

// Usage meters: the data side (snapshot, tones, texts). Pure: no `$`, no I/O. The drawing is in usageSvg.ts
// (desktop track) and usageRow.tsx (rows); the engine calls are in register.tsx.

/** What the engine last said, as stored in an atom: percents are whole numbers, times are epoch milliseconds. */
export type UsageSnap = {
  /** Context fill in percent, against the compaction window; null while the engine has no reading (fresh or just compacted). */
  context: number | null
  /** Tokens of the last response and the window they count against (the compaction window when it is the smaller); both or neither. */
  tokens?: number
  window?: number
  limits: { kind: string; percent: number; resetsAt?: number }[]
}

export const EMPTY_USAGE: UsageSnap = { context: null, limits: [] }

export type Tone = 'blue' | 'orange' | 'darkOrange' | 'red' | 'maroon'

export type Meter = {
  /** `context`, or the rate-limit window's kind (`five_hour`, `seven_day`, ...). */
  id: string
  isContext: boolean
  label: string
  /** Whole percent, not clamped (a spend limit can pass 100). */
  percent: number
  tone: Tone
  /** Muted text after the percent text: the time left to the window's reset; '' for the context or a passed reset. */
  reset: string
  /** What a screen reader says. */
  alt: string
  /** The hover text: context "142k / 200k tokens", a window "Resets Sat 14:00"; the alt when there is nothing more. */
  tip: string
}

/** From this context fill the Compact now button shows. */
export const CONTEXT_WARN_PERCENT = 70

/** Context scale: < 40 blue, 40-69 orange, 70-99 dark orange, 100 red. */
export function contextTone(percent: number): Tone {
  if (percent >= 100) return 'red'
  if (percent >= 70) return 'darkOrange'
  if (percent >= 40) return 'orange'

  return 'blue'
}

/** Rate-limit scale (5h, 7d, spend): < 70 blue, 70-89 orange, 90-99 red, 100 maroon. */
export function limitTone(percent: number): Tone {
  if (percent >= 100) return 'maroon'
  if (percent >= 90) return 'red'
  if (percent >= 70) return 'orange'

  return 'blue'
}

const whole = (value: number): number => Math.round(Math.max(value, 0))

/**
 * The context fill: the last response's tokens over the window compaction runs at (as /context reads it), else over the
 * model's window; null with no reading. `rawWindow` is the breakdown's `rawMaxTokens`.
 */
export function contextPercentOf(context: { tokens?: number; window: number; percent?: number }, rawWindow?: number): number | null {
  if (context.tokens !== undefined && rawWindow !== undefined && rawWindow > 0 && rawWindow < context.window) {
    return Math.min(100, whole((context.tokens / rawWindow) * 100))
  }

  return context.percent === undefined ? null : whole(context.percent)
}

/** The snapshot of the engine's answer (`$.session.usage()`); a bad reset time is left out. */
export function snapOf(
  context: { tokens?: number; window: number; percent?: number },
  rawWindow: number | undefined,
  limits: readonly { kind: string; percentUsed: number; resetsAt?: string }[],
): UsageSnap {
  const window = rawWindow !== undefined && rawWindow > 0 && rawWindow < context.window ? rawWindow : context.window
  const sizes = context.tokens !== undefined && context.tokens >= 0 && window > 0 ? { tokens: Math.round(context.tokens), window: Math.round(window) } : {}

  return {
    context: contextPercentOf(context, rawWindow),
    ...sizes,
    limits: limits
      .filter(limit => Number.isFinite(limit.percentUsed))
      .map(limit => {
        const at = limit.resetsAt === undefined ? NaN : Date.parse(limit.resetsAt)

        return { kind: limit.kind, percent: whole(limit.percentUsed), ...(Number.isNaN(at) ? {} : { resetsAt: at }) }
      }),
  }
}

type Limit = UsageSnap['limits'][number]

/** Drawing order of the windows: 5h, 7d, any other window, then the spend limit. */
const LIMIT_RANK: Record<string, number> = { five_hour: 0, seven_day: 1, spend_limit: 3 }
const rankOf = (kind: string): number => LIMIT_RANK[kind] ?? 2

/** The windows in drawing order, whatever order the engine listed them in (equal ranks keep their order). */
export function sortLimits(limits: readonly Limit[]): Limit[] {
  return limits
    .map((limit, index) => ({ limit, index }))
    .sort((a, b) => rankOf(a.limit.kind) - rankOf(b.limit.kind) || a.index - b.index)
    .map(entry => entry.limit)
}

/** A window whose reset time has passed no longer says anything; one without a reset time is kept. */
export const liveLimit = (limit: Limit, now: number): boolean => limit.resetsAt === undefined || limit.resetsAt > now

/** The last known windows with a new reading laid over them: a kind in the reading replaces its old figure, a kind the reading leaves out stays until its reset has passed. */
export function mergeLimits(known: readonly Limit[], reading: readonly Limit[], now: number): Limit[] {
  const seen = new Set(reading.map(limit => limit.kind))

  return sortLimits([...known.filter(limit => !seen.has(limit.kind) && liveLimit(limit, now)), ...reading])
}

/**
 * The snapshot after a reading. Windows are merged (see mergeLimits). The context fill of the reading wins; with none the last
 * known fill (and its sizes) stays, except after a compaction (`accept`), which takes the reading as it is, null included.
 */
export function mergeUsage(known: UsageSnap, reading: UsageSnap, now: number, accept = false): UsageSnap {
  const source = reading.context === null && !accept && known.context !== null ? known : reading
  const sizes = source.tokens !== undefined && source.window !== undefined ? { tokens: source.tokens, window: source.window } : {}

  return { context: source.context, ...sizes, limits: mergeLimits(known.limits, reading.limits, now) }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Checks one stored window; null for anything else. */
function parseLimit(value: unknown): Limit | null {
  if (!isRecord(value)) return null
  const { kind, percent, resetsAt } = value
  if (typeof kind !== 'string' || kind === '' || typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0) return null
  if (resetsAt !== undefined && (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt))) return null

  return { kind, percent: Math.round(percent), ...(resetsAt === undefined ? {} : { resetsAt }) }
}

/** The stored `{ at, limits }` record; null when the shape is wrong (the caller reports it). Passed resets are dropped. */
export function parseStoredLimits(value: unknown, now: number): Limit[] | null {
  if (!isRecord(value) || typeof value['at'] !== 'number' || !Array.isArray(value['limits'])) return null
  const limits: Limit[] = []
  for (const item of value['limits']) {
    const limit = parseLimit(item)
    if (limit === null) return null
    limits.push(limit)
  }

  return sortLimits(limits.filter(limit => liveLimit(limit, now)))
}

/** What the store keeps of a session's context fill. */
export type StoredContext = { context: number; tokens?: number; window?: number }

/** The stored context of one session; null when the shape is wrong. */
export function parseStoredContext(value: unknown): StoredContext | null {
  if (!isRecord(value)) return null
  const { context, tokens, window } = value
  if (typeof context !== 'number' || !Number.isFinite(context) || context < 0) return null
  if ((tokens === undefined) !== (window === undefined)) return null
  if (typeof tokens === 'number' && typeof window === 'number') {
    if (!Number.isFinite(tokens) || !Number.isFinite(window) || tokens < 0 || window <= 0) return null

    return { context: Math.round(context), tokens, window }
  }
  if (tokens !== undefined) return null

  return { context: Math.round(context) }
}

/** Two snapshots that draw the same (a reset time moving on counts, so the countdown stays right). */
export function sameUsage(a: UsageSnap, b: UsageSnap): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** The short name of a rate-limit window. */
export function limitLabel(kind: string, lang: Lang): string {
  if (kind === 'five_hour') return '5h'
  if (kind === 'seven_day') return '7d'
  if (kind === 'spend_limit') return MESSAGES[lang].usage.spend

  return kind.replace(/_/g, ' ')
}

/** Time left, shortest form: "12m", "3h 20m", "2d 5h" (the units follow the language). '' when it is over. */
export function countdownText(ms: number, lang: Lang): string {
  if (!(ms > 0)) return ''
  const words = MESSAGES[lang]
  const minutes = Math.max(Math.ceil(ms / 60_000), 1)
  if (minutes < 60) return words.usage.minutes(String(minutes))
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return words.hoursMinutes(String(hours), String(minutes % 60))

  return words.usage.days(String(Math.floor(hours / 24)), String(hours % 24))
}

/** Token count, short: 950, 142k, 1M, 1.5M. */
export function tokensText(n: number): string {
  if (n >= 1_000_000) return `${Math.round(n / 100_000) / 10}M`
  if (n >= 1000) return `${Math.round(n / 1000)}k`

  return String(Math.round(n))
}

/** One formatter per language and zone: building one is costly and the meters ask every second. */
const CLOCK_FORMATS = new Map<string, Intl.DateTimeFormat>()

/** The clock time of a reset in the language's own form: weekday and 24 h time ("Sat 14:00", "Cmt 14:00"). */
export function resetClock(at: number, lang: Lang, timeZone?: string): string {
  try {
    const key = `${lang}|${timeZone ?? ''}`
    let format = CLOCK_FORMATS.get(key)
    if (format === undefined) {
      format = new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(timeZone === undefined ? {} : { timeZone }) })
      CLOCK_FORMATS.set(key, format)
    }

    return format.format(new Date(at))
  } catch {
    return ''
  }
}

/** The meters in drawing order: context, then the windows as 5h, 7d, others, spend. `timeZone` is for tests; the clock is the person's own. */
export function metersOf(snap: UsageSnap, now: number, lang: Lang, timeZone?: string): Meter[] {
  const words = MESSAGES[lang].usage
  const list: Meter[] = []
  if (snap.context !== null) {
    list.push({
      id: 'context',
      isContext: true,
      label: words.context,
      percent: snap.context,
      tone: contextTone(snap.context),
      reset: '',
      alt: `${snap.context}% ${words.context}`,
      tip: snap.tokens !== undefined && snap.window !== undefined ? `${tokensText(snap.tokens)} / ${tokensText(snap.window)} ${words.tokens}` : `${snap.context}% ${words.context}`,
    })
  }
  for (const limit of sortLimits(snap.limits)) {
    const label = limitLabel(limit.kind, lang)
    const left = limit.resetsAt === undefined ? '' : countdownText(limit.resetsAt - now, lang)
    const clock = left === '' || limit.resetsAt === undefined ? '' : resetClock(limit.resetsAt, lang, timeZone)
    const alt = `${limit.percent}% ${label}${left === '' ? '' : ` · ${words.resetsIn(left)}`}`
    list.push({
      id: limit.kind,
      isContext: false,
      label,
      percent: limit.percent,
      tone: limitTone(limit.percent),
      reset: left,
      alt,
      tip: clock === '' ? alt : `${words.resetAt(clock)}`,
    })
  }

  return list
}

/** Compact now shows from 70 % context (the caller adds: no turn running, no compaction under way). */
export function needsCompact(snap: UsageSnap): boolean {
  return snap.context !== null && snap.context >= CONTEXT_WARN_PERCENT
}

/** The track's fill in cells or pixels: whole numbers, at least 1 for any use, never the full track before 100 %. */
export function fillOf(percent: number, size: number): number {
  if (percent <= 0) return 0
  if (percent >= 100) return size

  return Math.min(Math.max(Math.round((percent / 100) * size), 1), size - 1)
}

/** Whether `metersOf` would give any meter (it filters none): the cheap test for callers that only need that. */
export function hasMeters(snap: UsageSnap): boolean {
  return snap.context !== null || snap.limits.length > 0
}
