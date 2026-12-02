import test from 'node:test'
import assert from 'node:assert/strict'
import { runAgentTurn } from './agent.mjs'

const ask = (content = '列出文件') => [{ role: 'user', content }]
const reply = (content, tool_calls, reasoning_content) => ({
  choices: [{ message: { role: 'assistant', content, tool_calls, reasoning_content }, finish_reason: tool_calls?.length ? 'tool_calls' : 'stop' }],
})
const tool = (name, args, id = 'file-call') => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

test('官方 AgentLoop 发送原会话、执行工具并回送工具结果与模型思考字段', async () => {
  const history = [
    { role: 'system', content: '章节编辑' },
    { role: 'user', content: '上个问题' },
    { role: 'assistant', content: '上次答复' },
    ...ask('查看资料'),
  ]
  const events = []
  const seen = []
  const result = await runAgentTurn({
    messages: history,
    async requestModel({ tools, messages }) {
      seen.push(messages)
      assert.deepEqual(tools.map(item => item.function.name).sort(), [
        'list_files', 'propose_copy', 'propose_move', 'propose_replace', 'propose_write', 'read_file', 'search_files',
      ])
      assert.ok(tools.every(item => item.function.parameters.additionalProperties === false))
      return seen.length === 1 ? reply(null, [tool('read_file', { path: '资料.txt' })], 'provider-supplied-reasoning') : reply('已核对')
    },
    async executeTool(name, args, { signal }) {
      assert.equal(name, 'read_file')
      assert.equal(args.path, '资料.txt')
      assert.equal(signal.aborted, false)
      return { path: args.path, text: '实验记录' }
    },
    onEvent: event => events.push(event),
  })
  assert.equal(history[0].content, '章节编辑')
  assert.deepEqual(seen[0].slice(1), history.slice(1))
  assert.deepEqual(seen[1].slice(-2).map(item => item.role), ['assistant', 'tool'])
  assert.equal(seen[1].at(-2).reasoning_content, 'provider-supplied-reasoning')
  assert.equal(seen[1].at(-1).tool_call_id, 'file-call')
  assert.equal(JSON.parse(seen[1].at(-1).content).text, '实验记录')
  assert.deepEqual(events.map(event => event.type), ['tool-start', 'tool-result'])
  assert.deepEqual(result, { text: '已核对', toolCalls: 1 })
})

test('未知工具与伪造批准字段均不能进入主进程文件服务', async () => {
  let step = 0
  await runAgentTurn({
    messages: ask(), executeTool: assert.fail,
    async requestModel({ messages }) {
      if (++step === 1) return reply(null, [
        tool('shell', { command: 'unknown' }, 'unknown'),
        tool('propose_write', { path: 'a.md', content: 'data', approved: true }, 'extra-fields'),
      ])
      assert.ok(messages.at(-1).content.includes('未声明'))
      assert.deepEqual(messages.filter(message => message.role === 'tool').map(message => message.tool_call_id), ['unknown', 'extra-fields'])
      return reply('没有执行')
    },
  })
  assert.equal(step, 2)
})

test('普通对话可在无目录、无工具时保持原有消息格式', async () => {
  const initial = ask('解释概念')
  await runAgentTurn({
    toolsEnabled: false, messages: initial, executeTool: assert.fail,
    async requestModel({ tools, messages }) {
      assert.deepEqual(messages, initial)
      assert.deepEqual(tools, [])
      return reply('概念说明')
    },
  })
})

test('有工具可用时，概念问题可直接回答', async () => {
  const result = await runAgentTurn({
    messages: ask('解释均值和中位数的区别'), computer: true, executeTool: assert.fail,
    async requestModel({ tools, messages }) {
      assert.ok(tools.some(item => item.function.name === 'command_run'))
      assert.match(messages[0].content, /概念解释.*可直接回答/)
      return reply('均值是数据总和除以数量，中位数是排序后的中间位置。')
    },
  })
  assert.equal(result.toolCalls, 0)
})

test('根据文件定位和实际读取结果选择汇总工具', async () => {
  const responses = [
    reply(null, [tool('search_files', { query: '测量.csv' }, 'find')]),
    reply(null, [tool('read_file', { path: '实验/测量.csv' }, 'read')]),
    reply(null, [tool('command_run', { task: 'csv_summary', path: '实验/测量.csv' }, 'compute')]),
    reply('测量文件包含两条数据。'),
  ]
  const results = [{ entries: ['实验/测量.csv'] }, { text: '样本,测量值\na,4\nb,6' }, { exitCode: 0, stdout: 'rows: 2' }]
  const calls = []
  let step = 0
  const result = await runAgentTurn({
    messages: ask('在课题里找到测量.csv，检查后汇总数据。'), computer: true,
    async requestModel({ messages }) {
      assert.match(messages[0].content, /read_file.*search_files.*list_files/)
      assert.match(messages[0].content, /command_run.*退出码/)
      if (step) assert.deepEqual(JSON.parse(messages.at(-1).content), results[step - 1])
      return responses[step++]
    },
    executeTool(name, args) {
      calls.push([name, args])
      return results[calls.length - 1]
    },
  })
  assert.deepEqual(calls, [
    ['search_files', { query: '测量.csv' }],
    ['read_file', { path: '实验/测量.csv' }],
    ['command_run', { task: 'csv_summary', path: '实验/测量.csv' }],
  ])
  assert.deepEqual(result, { text: '测量文件包含两条数据。', toolCalls: 3 })
})

test('截图工具只提供给有视觉能力的模型，普通控件工具仍可用', async () => {
  for (const [supportsVision, fullComputerAccess] of [[false, true], [true, false], [true, true]]) {
    await runAgentTurn({
      messages: ask('读取一个窗口'), computer: true, supportsVision, fullComputerAccess, executeTool: assert.fail,
      async requestModel({ tools }) {
        const names = new Set(tools.map(item => item.function.name))
        assert.equal(names.has('desktop_screenshot'), supportsVision)
        assert.equal(names.has('computer_screen'), supportsVision && fullComputerAccess)
        assert.ok(names.has('desktop_read_window'))
        assert.ok(names.has('desktop_click'))
        assert.equal(names.has('computer_input'), fullComputerAccess)
        return reply('准备检查窗口。')
      },
    })
  }
})

test('宿主拒绝的操作回到模型作为失败结果，不产生成功回执', async () => {
  const events = []
  let requests = 0, executions = 0
  const result = await runAgentTurn({
    messages: ask('将概要保存为结果.md'), computer: true, onEvent: event => events.push(event),
    async requestModel({ messages }) {
      assert.match(messages[0].content, /用户拒绝授权时停止相应操作/)
      if (requests++ === 0) return reply(null, [tool('propose_write', { path: '结果.md', content: '概要' }, 'approval')])
      assert.equal(messages.at(-1).role, 'tool')
      assert.match(messages.at(-1).content, /用户拒绝保存/)
      return reply('保存环节未获授权。')
    },
    executeTool(name) {
      assert.equal(name, 'propose_write')
      executions++
      throw Object.assign(new Error('用户拒绝保存'), { code: 'USER_DENIED' })
    },
  })
  assert.equal(executions, 1)
  assert.equal(events.at(-1).outcome, 'denied')
  assert.equal(events.at(-1).ok, false)
  assert.equal(result.text, '保存环节未获授权。')
})

test('两个同时进行的对话即使产生相同调用 ID 也完全隔离', async () => {
  const outputs = await Promise.all(['论文 A', '论文 B'].map(async (label) => {
    let step = 0
    return runAgentTurn({
      messages: ask(label), executeTool: async () => label,
      async requestModel({ messages }) {
        assert.equal(messages[1].content, label)
        if (++step === 1) return reply(null, [tool('list_files', {})])
        assert.equal(messages.at(-1).content, label)
        return reply(label)
      },
    })
  }))
  assert.deepEqual(outputs.map(entry => entry.text), ['论文 A', '论文 B'])
})

test('工具等候用户批准时，取消会话会中止工具且不会再发模型请求', async () => {
  const controller = new AbortController()
  let steps = 0
  await assert.rejects(runAgentTurn({
    signal: controller.signal, messages: ask(),
    requestModel: async () => {
      steps++
      return reply(null, [tool('propose_write', { path: 'a.md', content: 'abc' })])
    },
    executeTool: async (_name, _args, { signal }) => {
      setImmediate(() => controller.abort(new Error('用户取消')))
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('取消写入')), { once: true }))
    },
  }), /用户取消/)
  assert.equal(steps, 1)
})

test('供应商失败不降级为成功，重复的调用 ID 不会再次执行', async () => {
  await assert.rejects(runAgentTurn({
    messages: ask(), executeTool: assert.fail,
    requestModel: () => { throw new Error('模型凭证失效') },
  }), /模型凭证失效/)
  let executed = 0
  await assert.rejects(runAgentTurn({
    messages: ask(),
    requestModel: () => reply(null, [tool('list_files', {})]),
    executeTool: () => { executed++; return [] },
  }), /重复或无效/)
  assert.equal(executed, 1)
})
