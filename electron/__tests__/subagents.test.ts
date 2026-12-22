import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { readFileMock } = vi.hoisted(() => ({ readFileMock: vi.fn() }))
vi.mock('fs/promises', () => ({ readFile: readFileMock }))

import { DONE_LINGER_MS, SubagentTracker, type SubagentInfo } from '../subagents'

const start = (id: string) =>
  JSON.stringify({ hook_event_name: 'SubagentStart', agent_id: id, agent_type: 'Explore', transcript_path: '/p/sess.jsonl' })
const stop = (id: string) => JSON.stringify({ hook_event_name: 'SubagentStop', agent_id: id })

describe('SubagentTracker', () => {
  let onChange: ReturnType<typeof vi.fn<(agents: SubagentInfo[]) => void>>
  let tracker: SubagentTracker
  beforeEach(() => {
    vi.useFakeTimers()
    readFileMock.mockReset().mockRejectedValue(new Error('ENOENT'))
    onChange = vi.fn()
    tracker = new SubagentTracker(onChange)
  })
  afterEach(() => vi.useRealTimers())

  it('shows an agent while it runs, then done, then removes it', () => {
    tracker.handleEvent(start('a1'))
    expect(tracker.list()).toEqual([{ id: 'a1', type: 'Explore', description: '', status: 'running' }])
    tracker.handleEvent(stop('a1'))
    expect(tracker.list()[0].status).toBe('done')
    vi.advanceTimersByTime(DONE_LINGER_MS)
    expect(tracker.list()).toEqual([])
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  // web-fetch agents send no SubagentStart/Stop hooks; the chat stream's task_* lines still show them.
  it('shows a chat-view task from task_started until it completes', () => {
    tracker.handleTask({ subtype: 'task_started', task_id: 'aca690bcc486f7dca', task_type: 'local_agent', subagent_type: 'web-fetch', description: 'Fetch example.com heading' })
    expect(tracker.list()).toEqual([{ id: 'aca690bcc486f7dca', type: 'web-fetch', description: 'Fetch example.com heading', status: 'running' }])
    tracker.handleTask({ subtype: 'task_progress', task_id: 'aca690bcc486f7dca' })
    expect(tracker.list()[0].status).toBe('running')
    tracker.handleTask({ subtype: 'task_updated', task_id: 'aca690bcc486f7dca', patch: { status: 'completed' } })
    expect(tracker.list()[0].status).toBe('done')
    vi.advanceTimersByTime(DONE_LINGER_MS)
    expect(tracker.list()).toEqual([])
  })

  it('keeps one row for an agent reported by both the hooks and the chat stream', () => {
    tracker.handleEvent(start('a1'))
    tracker.handleTask({ subtype: 'task_started', task_id: 'a1', task_type: 'local_agent', subagent_type: 'Explore', description: 'Map Git pages' })
    expect(tracker.list()).toEqual([{ id: 'a1', type: 'Explore', description: 'Map Git pages', status: 'running' }])
    tracker.handleTask({ subtype: 'task_notification', task_id: 'a1', status: 'completed' })
    tracker.handleEvent(stop('a1'))
    expect(tracker.list()).toHaveLength(1)
    expect(tracker.list()[0].status).toBe('done')
  })

  it('ignores tasks that are not subagents', () => {
    tracker.handleTask({ subtype: 'task_started', task_id: 'b1', task_type: 'local_bash', description: 'npm test' })
    expect(tracker.list()).toEqual([])
  })

  it('retries until the meta file holds the description', async () => {
    readFileMock.mockRejectedValueOnce(new Error('ENOENT')).mockResolvedValue('{"description":"Map Git pages"}')
    tracker.handleEvent(start('a1'))
    await vi.advanceTimersByTimeAsync(500)
    expect(readFileMock).toHaveBeenCalledWith('/p/sess/subagents/agent-a1.meta.json', 'utf8')
    expect(tracker.list()[0].description).toBe('Map Git pages')
  })

  it('keeps a resumed agent that was about to be removed', () => {
    tracker.handleEvent(start('a1'))
    tracker.handleEvent(stop('a1'))
    tracker.handleEvent(start('a1'))
    vi.advanceTimersByTime(DONE_LINGER_MS * 2)
    expect(tracker.list()[0].status).toBe('running')
  })

  it("drops interrupted agents at the parent's Stop, keeping background ones", () => {
    tracker.handleEvent(start('a1'))
    tracker.handleEvent(start('a2'))
    tracker.handleEvent(JSON.stringify({ hook_event_name: 'Stop', background_tasks: [{ id: 'a2' }] }))
    expect(tracker.list().map((a) => a.id)).toEqual(['a2'])
    // An older CLI without the list says nothing about what is running.
    tracker.handleEvent(JSON.stringify({ hook_event_name: 'Stop' }))
    expect(tracker.list()).toHaveLength(1)
  })

  it('ignores malformed payloads and unsafe ids', () => {
    for (const body of ['', 'nope', 'null', '{}', start('../../etc')]) tracker.handleEvent(body)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('clear empties the list and cancels pending removals', () => {
    tracker.handleEvent(start('a1'))
    tracker.handleEvent(stop('a1'))
    tracker.clear()
    expect(onChange).toHaveBeenLastCalledWith([])
    const calls = onChange.mock.calls.length
    vi.advanceTimersByTime(DONE_LINGER_MS)
    expect(onChange).toHaveBeenCalledTimes(calls)
  })
})
