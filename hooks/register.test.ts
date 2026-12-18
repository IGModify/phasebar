import { expect, mock, test } from 'claude-code/testing'

const PLAN = ['# Login ekle', '', '## Backend', '- Rota oluştur', '- Şema yaz', '', '## Frontend', '- Form çiz'].join('\n')

type Surface = 'desktop' | 'terminal'

async function expandAndCollapse(surface: Surface): Promise<void> {
  test(`${surface}: collapse button shows the phase list and hides it again; the agents suffix goes while open`, async ($, on) => {
    const problems: string[] = []
    on('ui.toast', async (_$, e) => {
      problems.push(String(Reflect.get(e, 'message') ?? JSON.stringify(e)))

      return { value: undefined }
    })
    on('ui.status', async () => ({ value: undefined }))
    mock.clock(on, { now: 1000 })
    mock.store(on)
    on('session.id', async () => ({ value: 'test-session' }))
    on('tool.call', async (_$, e, next) => (e.tool === 'ExitPlanMode' ? { result: { plan: PLAN } } : next(e)))
    on('agent.spawn', async (_$, e) => ({ agentId: `id-${e.description}`, model: 'sonnet' }))
    await $.tool.call({ tool: 'ExitPlanMode' })
    await $.agent.spawn({ tool_use_id: 't1', prompt: 'x', description: 'Rota oluştur', subagentType: 'general-purpose', parentModel: 'opus' } as never)
    await $.agent.spawn({ tool_use_id: 't2', prompt: 'x', description: 'Yardımcı araştırma', subagentType: 'Explore', parentModel: 'opus' } as never)
    const ui = await $.ui.mount({
      plugin: 'phasebar',
      surface,
      component: 'AbovePrompt',
      props: { bodyColumns: 200 },
    } as never)
    const mounted = ui as unknown as {
      find: (q: { text?: string | RegExp; key?: string }) => Promise<unknown>
      press: (t: { key: string }) => Promise<unknown>
    }
    expect(problems).toEqual([])
    expect(await mounted.find({ text: 'Backend' })).toBeUndefined()
    expect(await mounted.find({ text: /2 ajan/ })).toBeDefined()
    await mounted.press({ key: 'collapse' })
    expect(await mounted.find({ text: 'Backend' })).toBeDefined()
    expect(await mounted.find({ text: /2 ajan/ })).toBeUndefined()
    await mounted.press({ key: 'collapse' })
    expect(await mounted.find({ text: 'Backend' })).toBeUndefined()
    expect(await mounted.find({ text: /2 ajan/ })).toBeDefined()
  })
}

void expandAndCollapse('desktop')
void expandAndCollapse('terminal')
