// The mod's settings, read in ONE place. Pure: no `$`, no I/O. `register(on, options)` calls
// `readSettings` once per load; the engine reloads the module (so `register` runs again with the
// new `options`) whenever a userConfig field changes in /config.

import { MESSAGES, resolveLang } from './i18n'
import type { Lang } from './i18n'

export type Settings = {
  /** Language of every person-facing text (see i18n.ts); an unknown value is English. */
  lang: Lang
  /** Layer 2 (model reporting) as configured; the session override of /phasebar-report wins over it. */
  reporting: boolean
  shimmer: boolean
  showAgents: boolean
  /** Hide the host's own task-list card (the transcript row of the task-list tools): the bar already shows it. */
  hideTaskCard: boolean
  /** Milliseconds a finished bar stays; 0 keeps it until the next message. */
  doneMs: number
  /** Milliseconds without any event before a task counts as stalled. */
  stallMs: number
  /** The stall threshold of the last phase: the setting, but at most 30 s. */
  lastPhaseStallMs: number
}

export const DEFAULT_DONE_SECONDS = 60
export const DEFAULT_STALL_SECONDS = 60
export const MIN_STALL_SECONDS = 10
export const MAX_SECONDS = 86_400
export const LAST_PHASE_STALL_SECONDS = 30

/** A whole number from `options`, clamped to [min, max]; a missing, non-numeric or non-finite value gives the fallback. */
function whole(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback

  return Math.min(Math.max(Math.round(value), min), max)
}

export function readSettings(options: Readonly<Record<string, unknown>>): Settings {
  const stallSeconds = whole(options['stallSeconds'], DEFAULT_STALL_SECONDS, MIN_STALL_SECONDS, MAX_SECONDS)

  return {
    lang: resolveLang(options['language']),
    reporting: options['reporting'] === true,
    shimmer: options['shimmer'] !== false,
    showAgents: options['showAgents'] !== false,
    hideTaskCard: options['hideTaskCard'] !== false,
    doneMs: whole(options['doneSeconds'], DEFAULT_DONE_SECONDS, 0, MAX_SECONDS) * 1000,
    stallMs: stallSeconds * 1000,
    lastPhaseStallMs: Math.min(stallSeconds, LAST_PHASE_STALL_SECONDS) * 1000,
  }
}

/** The effective layer-2 switch: the session's override when there is one, else the setting. */
export function effectiveReporting(setting: boolean, override: boolean | null): boolean {
  return override ?? setting
}

/** The slash commands the mod registers, with their descriptions in `lang`. */
export function commandList(lang: Lang): { name: string; description: string }[] {
  const text = MESSAGES[lang].describe

  return [
    { name: 'phasebar', description: text.phasebar },
    { name: 'phasebar-clear', description: text.clear },
    { name: 'phasebar-report', description: text.report },
  ]
}
