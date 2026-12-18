import { MESSAGES } from './i18n'
import type { Lang } from './i18n'

// Pure text helpers shared by the bar drawing and the compact row.

// Control characters (C0, DEL, C1) are never shown.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]+/g

/** Removes control characters (replaced by a space) and trims. */
export function clean(text: string): string {
  return text.replace(CONTROL, ' ').trim()
}

/** Escapes text for XML (element content and attribute values) after stripping control characters. */
export function escapeXml(text: string): string {
  return clean(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** "12 s", "4 min 12 s", "1 h 5 min" (the units follow `lang`). */
export function formatDuration(ms: number, lang: Lang = 'en'): string {
  const total = Math.max(Math.floor(ms / 1000), 0)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const words = MESSAGES[lang]
  if (hours > 0) return words.hoursMinutes(String(hours), String(minutes))
  if (minutes > 0) return words.minutesSeconds(String(minutes), String(seconds))

  return words.seconds(String(seconds))
}

/** At most `max` words of a title, with an ellipsis when cut. */
export function shortTitle(title: string, max = 4): string {
  const words = clean(title).split(/\s+/).filter(word => word !== '')
  if (words.length <= max) return words.join(' ')

  return `${words.slice(0, max).join(' ')}…`
}

/**
 * Short model name for display: "claude-haiku-5-5" is "haiku 5.5", "claude-sonnet-5-5[1m]" is
 * "sonnet 5.5". Aliases ("sonnet", "inherit") and unknown strings pass through, cleaned.
 */
export function shortModel(id: string): string {
  const plain = clean(id)
    .replace(/\[[^\]]*\]$/, '')
    .replace(/^claude-/, '')
    .trim()
  const dotted = /^(.+?)-(\d{1,2})-(\d{1,2})$/.exec(plain)
  if (dotted?.[1] !== undefined) return `${dotted[1]} ${dotted[2]}.${dotted[3]}`
  const whole = /^(.+?)-(\d{1,2})$/.exec(plain)
  if (whole?.[1] !== undefined) return `${whole[1]} ${whole[2]}`

  return plain
}
