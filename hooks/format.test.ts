import { expect, test } from 'claude-code/testing'

import { shortModel } from './format'
import { agentRows } from './expandedData'

test('shortModel: prefix, [..] suffix and trailing version', () => {
  expect(shortModel('claude-haiku-5-5')).toBe('haiku 5.5')
  expect(shortModel('claude-sonnet-5-5[1m]')).toBe('sonnet 5.5')
  expect(shortModel('claude-opus-5-5')).toBe('opus 5.5')
  expect(shortModel('claude-fable-5-2')).toBe('fable 5.2')
  expect(shortModel('claude-opus-5')).toBe('opus 5')
})

test('shortModel: aliases stay, unknown strings pass through cleaned', () => {
  for (const alias of ['sonnet', 'haiku', 'inherit']) expect(shortModel(alias)).toBe(alias)
  expect(shortModel(' gpt\u0007-x ')).toBe('gpt -x')
  expect(shortModel('claude-3-5-sonnet-20241022')).toBe('3-5-sonnet-20241022')
})

test('agent rows show the short model', () => {
  const rows = agentRows([{ agentId: 'a', description: 'd', subagentType: 'x', model: 'claude-sonnet-5-5[1m]', startedAt: 0, status: 'running', currentTool: 'Edit a.ts' }], 1000)
  expect(rows.rows[0]?.info).toBe('sonnet 5.5 · Edit a.ts')
})
