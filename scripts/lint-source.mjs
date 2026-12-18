// Static source check for the mod: no silent catches, no `any`, `$` always an EngineInterface.
//
// Why a script and not a *.test.ts: tests run in the hooks sandbox (no fs, no import()), so a test
// cannot read the source. Run it from the mod folder:  node scripts/lint-source.mjs
// It scans hooks/*.ts and hooks/*.tsx (tests and fixtures too, for the first two rules) and exits 1 on a finding.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const dir = join(root, 'hooks')

/** Comments and string contents are blanked (newlines kept) so words in them never match. */
export function blank(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, lead) => lead + ' '.repeat(m.length - lead.length))
    .replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, m => m[0] + ' '.repeat(Math.max(m.length - 2, 0)) + m[0])
}

const RULES = [
  {
    name: 'empty .catch() handler',
    // .catch(() => {}), .catch(() => undefined), .catch(() => null), .catch(e => void 0)
    pattern: /\.catch\(\s*(?:async\s*)?(?:\([^)]*\)|\w+)?\s*=>\s*(?:\{\s*\}|undefined|null|void 0)\s*\)/g,
    scope: 'all',
  },
  {
    name: 'rejection swallowed by .then(ok, () => undefined)',
    pattern: /\.then\([^()]*(?:\([^()]*\)[^()]*)*,\s*\(\)\s*=>\s*(?:undefined|\{\s*\}),?\s*\)/g,
    scope: 'all',
    // Audited: the dispatcher chains keep going after a failure; the failure itself is returned to the caller, which reports it.
    allowAfter: /caller|safely/,
  },
  {
    name: 'empty catch block',
    pattern: /catch\s*(?:\([^)]*\))?\s*\{\s*\}/g,
    scope: 'all',
  },
  {
    name: 'catch block that only does `void error`',
    pattern: /catch\s*\((\w+)\)\s*\{\s*void \1\s*\}/g,
    scope: 'all',
    // The last-resort steps of `report` (a failing toast or status line: the next step has been tried already).
    allowIdents: new Set(['toastError', 'statusError']),
    allowFiles: new Set(['bridge.ts']),
  },
  {
    name: '`any` type',
    pattern: /:\s*any\b|\bas any\b|<any>|\bany\[\]|\bArray<any>|\bPromise<any>|\bRecord<[^>]*,\s*any>/g,
    scope: 'all',
  },
  {
    name: '`$` not typed EngineInterface',
    pattern: /\$\s*:\s*(?!EngineInterface\b)[A-Za-z_]\w*/g,
    scope: 'production',
  },
  {
    name: 'ts-ignore',
    pattern: /@ts-ignore|@ts-nocheck/g,
    scope: 'all',
  },
]

const isTest = file => /\.test\.tsx?$/.test(file) || file === 'fixtures.ts'

export function scan(file, source) {
  const clean = blank(source)
  const lines = source.split('\n')
  const found = []
  for (const rule of RULES) {
    if (rule.scope === 'production' && isTest(file)) continue
    for (const match of clean.matchAll(rule.pattern)) {
      const line = clean.slice(0, match.index).split('\n').length
      if (rule.allowIdents?.has(match[1]) && rule.allowFiles?.has(file)) continue
      if (rule.allowAfter) {
        const before = lines.slice(Math.max(line - 4, 0), line).join('\n')
        if (rule.allowAfter.test(before)) continue
      }
      found.push(`${file}:${line}: ${rule.name}: ${lines[line - 1]?.trim() ?? ''}`)
    }
  }

  return found
}

function selfTest() {
  const bad = {
    'a.ts': [
      'x.catch(() => {})',
      'x.catch(e => undefined)',
      'try { f() } catch {}',
      'try { f() } catch (e) { /* nothing */ }',
      'try { f() } catch (e) { void e }',
      'let a: any = 1',
      'const b = c as any',
      'function f($: Foo) {}',
      'p.then(a => a, () => undefined)',
    ].join('\n'),
  }
  const expected = 9
  const got = scan('a.ts', bad['a.ts']).length
  if (got !== expected) throw new Error(`self-test: expected ${expected} findings, got ${got}`)
  const ok = ['// a catch {} in a comment', "const s = 'x.catch(() => {})'", 'function f($: EngineInterface) {}', 'try { f() } catch (e) { report(e) }'].join('\n')
  if (scan('b.ts', ok).length !== 0) throw new Error('self-test: false positive')
}

selfTest()
const files = readdirSync(dir).filter(name => /\.tsx?$/.test(name))
const findings = files.flatMap(name => scan(name, readFileSync(join(dir, name), 'utf8')))
if (findings.length > 0) {
  process.stderr.write(`${findings.join('\n')}\n`)
  process.exit(1)
}
process.stdout.write(`source check ok: ${files.length} files, no silent catch, no any, $ is EngineInterface\n`)
