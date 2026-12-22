import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ClaudeChat } from '../ClaudeChat'
import { useClaudeChatStore } from '@/stores/claudeChatStore'
import { useClaudeStore } from '@/stores/claudeStore'
import { usePeekEventStore } from '@/stores/peekEventStore'

const api = { claudeChatSpawn: vi.fn(), claudeChatContinue: vi.fn(), claudeChatSessions: vi.fn(), sessionSave: vi.fn() }
const HOUR = 3_600_000
const search = () => screen.getByLabelText('Search sessions')

async function open() {
  useClaudeStore.getState().resumeSession('/project')
  render(<ClaudeChat id="a" kind="claude" cwd="/project" onSwitchToTerminal={vi.fn()} />)
  await screen.findByText('Cart total')
}

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset())
  api.claudeChatContinue.mockResolvedValue(true)
  api.claudeChatSessions.mockResolvedValue([
    { id: 's1', title: 'Gift cards', detail: 'Send the email', at: Date.now(), openIn: 'b' },
    { id: 's2', title: 'Cart total', detail: 'Add a test', at: Date.now() - 3 * HOUR },
    { id: 's3', title: 'Opening hours', detail: '', at: Date.now() - 100 * HOUR },
  ])
  ;(window as any).api = { ...(window as any).api, ...api }
  useClaudeChatStore.setState({ chats: {}, parked: {} })
  useClaudeStore.setState({
    instances: [{ id: 'a', kind: 'claude', hue: '#fff', view: 'chat' }, { id: 'b', kind: 'claude', hue: '#0af', view: 'chat' }],
    activeInstanceId: 'a', busyByInstance: {}, waitingByInstance: {}, titleByInstance: { a: 'Now' }, pendingInjection: null,
  })
})
afterEach(cleanup)

describe('SessionPicker', () => {
  it('takes the place of the chat and continues the clicked session there', async () => {
    await open()
    expect(screen.queryByLabelText('Message Claude')).toBeNull()
    expect(screen.getByText('3h')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Cart total'))
    expect(api.claudeChatContinue).toHaveBeenCalledWith('/project', 'a', 'claude', expect.any(Boolean), 's2')
    expect(screen.getByLabelText('Message Claude')).toBeInTheDocument()
  })

  it('goes to the session that already has it open', async () => {
    await open()
    expect(screen.getByText('open')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Gift cards'))
    expect(useClaudeStore.getState().activeInstanceId).toBe('b')
    expect(api.claudeChatContinue).not.toHaveBeenCalled()
  })

  it('searches titles and messages, and picks with the keyboard', async () => {
    await open()
    fireEvent.change(search(), { target: { value: 'e' } })
    fireEvent.keyDown(search(), { key: 'ArrowDown' })
    fireEvent.change(search(), { target: { value: 'nothing' } })
    expect(screen.getByText('No matches')).toBeInTheDocument()
    fireEvent.keyDown(search(), { key: 'Enter' })
    expect(api.claudeChatContinue).not.toHaveBeenCalled()
    fireEvent.change(search(), { target: { value: 'a test' } })
    fireEvent.keyDown(search(), { key: 'Enter' })
    expect(api.claudeChatContinue.mock.calls[0][4]).toBe('s2')
  })

  it('clears the search on Escape, then goes back to the chat', async () => {
    await open()
    fireEvent.change(search(), { target: { value: 'cart' } })
    fireEvent.keyDown(search(), { key: 'Escape' })
    expect(screen.getByText('Opening hours')).toBeInTheDocument()
    fireEvent.keyDown(search(), { key: 'Escape' })
    expect(screen.getByLabelText('Message Claude')).toBeInTheDocument()
  })

  it('says so and keeps the title when it could not continue', async () => {
    api.claudeChatContinue.mockResolvedValue(false)
    const show = vi.spyOn(usePeekEventStore.getState(), 'show')
    useClaudeStore.getState().previousSession('/project')
    await waitFor(() => expect(show).toHaveBeenCalledWith('No earlier session to continue', 'claude'))
    expect(useClaudeStore.getState().titleByInstance.a).toBe('Now')
    // It was not shown before, so it still has to start.
    expect(api.claudeChatSpawn).toHaveBeenCalledTimes(1)
  })
})
