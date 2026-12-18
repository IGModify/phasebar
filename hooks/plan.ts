import { normalizeTitle } from './engine'

export type ParsedStep = { id: string; title: string }

export type ParsedPhase = { title: string; steps: ParsedStep[] }

export type ParsedPlan = {
  /** Display title, at most 4 words. */
  title: string
  /** Title as written in the plan. */
  fullTitle: string
  phases: ParsedPhase[]
}

const MAX_TITLE_WORDS = 4

const ANSI_OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g
const ANSI_CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g
// C0 (except \n and \t), DEL and C1.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/
const ITEM = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+(.*)$/
const FENCE = /^ {0,3}(```|~~~)/
// Exact names only, compared after normalizeTitle (Turkish-safe, case and diacritics folded).
const SKIPPED = ['Context', 'Verification', 'Doğrulama', 'Kullanıcı kontrolleri', 'Manual checks', 'Notlar'].map(normalizeTitle)

function sanitize(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(ANSI_OSC, '')
    .replace(ANSI_CSI, '')
    .replace(CONTROL, '')
}

function stripMarkdown(text: string): string {
  return text
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/\*(?=\S)([^*]+?)(?<=\S)\*/g, '$1')
    .replace(/(^|[^\w])_(?=\S)([^_]+?)(?<=\S)_(?=[^\w]|$)/g, '$1$2')
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function indentOf(whitespace: string): number {
  let width = 0
  for (const ch of whitespace) width += ch === '\t' ? 4 : 1

  return width
}

function isSkippedName(name: string): boolean {
  const key = normalizeTitle(name.replace(/^\d+[.)]\s*/, '').replace(/\s*:\s*$/, ''))

  return SKIPPED.includes(key)
}

function shortTitle(full: string): string {
  return full.split(' ').slice(0, MAX_TITLE_WORDS).join(' ')
}

function findTitle(lines: string[]): string {
  let fence: string | null = null
  let firstLine = ''
  for (const line of lines) {
    const fenceMatch = FENCE.exec(line)
    if (fence !== null) {
      if (fenceMatch?.[1] === fence) fence = null
      continue
    }
    if (fenceMatch) {
      fence = fenceMatch[1] ?? '```'
      continue
    }
    const heading = HEADING.exec(line)
    if (heading && (heading[1] ?? '').length === 1) return stripMarkdown(heading[2] ?? '')
    if (firstLine === '' && line.trim() !== '') {
      const bare = heading ? (heading[2] ?? '') : (ITEM.exec(line)?.[2] ?? line)
      firstLine = stripMarkdown(bare)
    }
  }

  return firstLine
}

type Section = { title: string | null; skipped: boolean; items: string[] }

function parse(markdown: string): ParsedPlan | null {
  const lines = sanitize(markdown).split('\n')

  const fullTitle = findTitle(lines)
  let titleConsumed = false
  let current: Section = { title: null, skipped: false, items: [] }
  const sections: Section[] = [current]
  let skipLevel = 0 // level of the skipped heading we are inside, 0 = none
  let base = -1
  let fence: string | null = null

  for (const line of lines) {
    const fenceMatch = FENCE.exec(line)
    if (fence !== null) {
      if (fenceMatch?.[1] === fence) fence = null
      continue
    }
    if (fenceMatch) {
      fence = fenceMatch[1] ?? '```'
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) {
      const level = (heading[1] ?? '').length
      const text = stripMarkdown(heading[2] ?? '')
      if (level === 1 && !titleConsumed && text === fullTitle) {
        titleConsumed = true
        continue
      }
      if (skipLevel > 0 && level > skipLevel) continue
      skipLevel = 0
      const skipped = isSkippedName(text)
      if (skipped) skipLevel = level
      current = { title: text, skipped, items: [] }
      sections.push(current)
      base = -1
      continue
    }

    if (line.trim() === '') continue

    const item = ITEM.exec(line)
    if (item) {
      const indent = indentOf(item[1] ?? '')
      if (base === -1 || indent <= base) {
        base = indent
        if (!current.skipped) {
          const title = stripMarkdown((item[2] ?? '').replace(/^\[[ xX]\]\s+/, ''))
          if (title !== '') current.items.push(title)
        }
      }
      continue
    }
  }

  const phases: ParsedPhase[] = []
  for (const section of sections) {
    if (section.skipped || section.items.length === 0) continue
    phases.push({
      title: section.title ?? fullTitle,
      steps: section.items.map((title, s) => ({ id: `p${phases.length}s${s}`, title })),
    })
  }

  if (phases.length === 0) return null

  return { title: shortTitle(fullTitle), fullTitle, phases }
}

export function parsePlan(markdown: string): ParsedPlan | null {
  if (typeof markdown !== 'string' || markdown.trim() === '') return null
  // No catch: a parser bug fails the calling hook, and the engine reports it.
  return parse(markdown)
}
