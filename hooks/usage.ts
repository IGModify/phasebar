import type { Lang } from './i18n'
import { MESSAGES } from './i18n'

// Usage meters: the data side (snapshot, tones, texts). Pure: no `$`, no I/O. The drawing is in usageSvg.ts
// (desktop track) and usageRow.tsx (rows); the engine calls are in register.tsx.

/** What the engine last said, as stored in an atom: percents are whole numbers, times are epoch milliseconds. */
export type UsageSnap = {
  /** Context fill in percent, against the compaction window; null while the engine has no reading (fresh or just compacted). */
  context: number | null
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
  /** What a screen reader or a tooltip says. */
  alt: string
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
  return {
    context: contextPercentOf(context, rawWindow),
    limits: limits
      .filter(limit => Number.isFinite(limit.percentUsed))
      .map(limit => {
        const at = limit.resetsAt === undefined ? NaN : Date.parse(limit.resetsAt)

        return { kind: limit.kind, percent: whole(limit.percentUsed), ...(Number.isNaN(at) ? {} : { resetsAt: at }) }
      }),
  }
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

/** Time left, shortest form: "12 min", "3 h 20 min", "2 d 5 h". '' when it is over. */
export function countdownText(ms: number, lang: Lang): string {
  if (!(ms > 0)) return ''
  const words = MESSAGES[lang]
  const minutes = Math.max(Math.ceil(ms / 60_000), 1)
  if (minutes < 60) return words.usage.minutes(String(minutes))
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return words.hoursMinutes(String(hours), String(minutes % 60))

  return words.usage.days(String(Math.floor(hours / 24)), String(hours % 24))
}

/** The meters in drawing order: context, then the windows as the engine listed them. */
export function metersOf(snap: UsageSnap, now: number, lang: Lang): Meter[] {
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
    })
  }
  for (const limit of snap.limits) {
    const label = limitLabel(limit.kind, lang)
    const left = limit.resetsAt === undefined ? '' : countdownText(limit.resetsAt - now, lang)
    list.push({
      id: limit.kind,
      isContext: false,
      label,
      percent: limit.percent,
      tone: limitTone(limit.percent),
      reset: left,
      alt: `${limit.percent}% ${label}${left === '' ? '' : ` · ${words.resetsIn(left)}`}`,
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
