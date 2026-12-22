import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ClaudeChat } from '../ClaudeChat'
import { groupChat } from '../claudeToolView'
import { useClaudeChatStore } from '@/stores/claudeChatStore'
import { useClaudeStore } from '@/stores/claudeStore'
import { useFontSizeStore } from '@/stores/fontSizeStore'
import { useInstanceFontSizeStore } from '@/stores/instanceFontSizeStore'
import type { ChatEvent, ChatItem } from '../../../../electron/claudeChatTypes'

const ID = 'chat-1'
const api = { claudeChatSpawn: vi.fn(), claudeChatSend: vi.fn(), claudeChatAnswer: vi.fn(), claudeChatControl: vi.fn(), claudeWrite: vi.fn(), sessionSave: vi.fn() }
const receive = (event: ChatEvent) => useClaudeChatStore.getState().receive(ID, event)
const onSwitch = vi.fn()

function open(items: ChatItem[] = [], busy = false) {
  useClaudeChatStore.getState().start('/project', ID, 'claude')
  receive({ type: 'reset', items, asks: [], busy, info: { mode: 'default', commands: [{ name: 'compact', description: 'Shorten' }, { name: 'context', description: 'Usage' }] } })
  return render(<ClaudeChat id={ID} kind="claude" cwd="/project" onSwitchToTerminal={onSwitch} />)
}
const box = () => screen.getByLabelText('Message Claude') as HTMLTextAreaElement
const panel = (container: HTMLElement) => container.firstElementChild as HTMLElement

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset())
  onSwitch.mockReset()
  ;(window as any).api = { ...(window as any).api, ...api }
  useClaudeChatStore.setState({ chats: {}, parked: {} })
  useClaudeStore.setState({ instances: [{ id: ID, kind: 'claude', hue: '#fff', view: 'chat' }], activeInstanceId: ID, busyByInstance: {}, waitingByInstance: {}, titleByInstance: {}, pendingInjection: null })
  useInstanceFontSizeStore.getState().resetAll()
  useFontSizeStore.setState({ fontSize: 10 })
})
afterEach(() => {
  cleanup()
  useFontSizeStore.setState({ fontSize: 13 })
})

describe('font size', () => {
  it('zooms only this panel on Cmd and = - 0', () => {
    const { container } = open()
    const zoom = () => Number((panel(container).style as any).zoom)
    expect(zoom()).toBe(1)
    fireEvent.keyDown(box(), { key: '=', metaKey: true })
    fireEvent.keyDown(box(), { key: '=', metaKey: true })
    expect(zoom()).toBe(1.2)
    fireEvent.keyDown(box(), { key: '-', metaKey: true })
    expect(zoom()).toBe(1.1)
    fireEvent.keyDown(box(), { key: '0', metaKey: true })
    expect(zoom()).toBe(1)
    expect(useFontSizeStore.getState().fontSize).toBe(10)
  })

  it('leaves Cmd+Shift for the app-wide size', () => {
    open()
    expect(fireEvent.keyDown(box(), { key: '+', metaKey: true, shiftKey: true })).toBe(true)
    expect(useInstanceFontSizeStore.getState().overrides).toEqual({})
  })
})

describe('messages', () => {
  it('sends on Enter and empties the box', () => {
    open()
    fireEvent.change(box(), { target: { value: 'Hello' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(api.claudeChatSend).toHaveBeenCalledWith(ID, 'Hello', [])
    expect(box().value).toBe('')
  })

  it('jumps back to the end on send after the user scrolled up to read', () => {
    const { container } = open()
    const list = container.querySelector('.overflow-y-auto') as HTMLElement
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 1000 })
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 200 })
    list.scrollTop = 100
    fireEvent.scroll(list)
    fireEvent.change(box(), { target: { value: 'Hello' } })
    expect(list.scrollTop).toBe(100)
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(list.scrollTop).toBe(1000)
  })

  it('copies the user\'s own message, and offers no copy for a picture-only one', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    open([
      { kind: 'user', id: 'u1', text: 'Fix the login bug' },
      { kind: 'user', id: 'u2', text: '', images: [{ thumb: 'data:image/png;base64,AAAA', path: '/tmp/shot.png', width: 10, height: 10 }] },
    ])
    const copies = screen.getAllByTitle('Copy')
    expect(copies).toHaveLength(1)
    fireEvent.click(copies[0])
    expect(writeText).toHaveBeenCalledWith('Fix the login bug')
  })

  it('walks earlier messages with Up and Down, then gives back what was typed', () => {
    open([
      { kind: 'user', id: 'u1', text: 'first' },
      { kind: 'user', id: 'u2', text: '/compact' },
      { kind: 'user', id: 'u3', text: 'third' },
    ])
    fireEvent.change(box(), { target: { value: 'typing' } })
    const key = (k: string) => fireEvent.keyDown(box(), { key: k })
    key('ArrowUp')
    expect(box().value).toBe('third')
    key('ArrowUp')
    expect(box().value).toBe('/compact')
    expect(screen.queryByRole('listbox')).toBeNull()
    key('ArrowUp')
    expect(box().value).toBe('first')
    key('ArrowUp')
    expect(box().value).toBe('first')
    key('ArrowDown')
    key('ArrowDown')
    expect(box().value).toBe('third')
    key('ArrowDown')
    expect(box().value).toBe('typing')
  })

  it('leaves Up to the caret when it is not on the first line', () => {
    open([{ kind: 'user', id: 'u1', text: 'earlier' }])
    fireEvent.change(box(), { target: { value: 'one\ntwo' } })
    box().setSelectionRange(6, 6)
    fireEvent.keyDown(box(), { key: 'ArrowUp' })
    expect(box().value).toBe('one\ntwo')
  })

  it('shows the jump button while scrolled up, with the dot turned by how far, and pulses on new output', () => {
    const { container } = open([{ kind: 'user', id: 'u1', text: 'hi' }])
    const list = container.querySelector('.overflow-y-auto') as HTMLElement
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 1200 })
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 200 })
    const jump = screen.getByLabelText('Jump to latest')
    const orbit = () => (jump.children[jump.children.length - 2] as HTMLElement).style.transform

    list.scrollTop = 1000
    fireEvent.scroll(list)
    expect(jump.className).toContain('opacity-0')

    list.scrollTop = 750 // 25% of the way up
    fireEvent.scroll(list)
    expect(jump.className).not.toContain('opacity-0')
    expect(orbit()).toBe('rotate(-90deg)')
    expect(jump.className).not.toContain('text-accent')

    act(() => receive({ type: 'items', items: [{ kind: 'text', id: 't1', text: 'More below' }] }))
    expect(jump.className).toContain('text-accent')

    const scrollTo = vi.fn()
    list.scrollTo = scrollTo
    fireEvent.click(jump)
    expect(scrollTo).toHaveBeenCalledWith({ top: 1200, behavior: 'smooth' })
  })

  it('shows a fenced code block with its language and a copy button for just the code', () => {
    open([{ kind: 'user', id: 'u1', text: 'how?' }, { kind: 'text', id: 't1', text: 'Rebuild it:\n\n```bash\nnpm run rebuild\n```\n\nThen restart.' }, { kind: 'end', id: 'e', ms: 1000 }])
    expect(screen.getByText('bash')).toBeTruthy()
    expect(screen.getByText('npm run rebuild').closest('pre')).toBeTruthy()
  })

  it('completes a command before sending it', () => {
    open()
    fireEvent.change(box(), { target: { value: '/comp' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(box().value).toBe('/compact ')
    expect(api.claudeChatSend).not.toHaveBeenCalled()
  })

  it('changes the permission mode from its menu', () => {
    open()
    fireEvent.click(screen.getByLabelText('Model'))
    fireEvent.click(screen.getByLabelText('Permission mode'))
    expect(screen.getAllByRole('listbox')).toHaveLength(1)
    fireEvent.click(screen.getByRole('option', { name: 'Plan' }))
    expect(api.claudeChatControl).toHaveBeenCalledWith(ID, { action: 'mode', mode: 'plan' })
  })

  it('stops Claude on Escape', () => {
    open([], true)
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(api.claudeChatControl).toHaveBeenCalledWith(ID, { action: 'interrupt' })
  })

  it('refuses a picture that is too large until it is removed', async () => {
    open()
    const file = new File(['x'], 'big.png', { type: 'image/png' })
    Object.defineProperty(file, 'size', { value: 8 * 1024 * 1024 })
    fireEvent.change(box(), { target: { value: 'Look' } })
    fireEvent.paste(box(), { clipboardData: { files: [file] } })
    await screen.findByText(/over the 5 MB limit/)
    expect((screen.getByLabelText('Send') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Remove big.png'))
    expect((screen.getByLabelText('Send') as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('requests', () => {
  it('pins an approval and sends the answer', () => {
    open([], true)
    receive({ type: 'ask', ask: { id: 'r', tool: 'Bash', input: { command: 'npm test' }, canAlways: true } })
    cleanup()
    render(<ClaudeChat id={ID} kind="claude" cwd="/project" onSwitchToTerminal={onSwitch} />)
    expect(screen.getByText('$ npm test')).toBeTruthy()
    fireEvent.click(screen.getByText('Always allow'))
    expect(api.claudeChatAnswer).toHaveBeenCalledWith(ID, 'r', { allow: true, always: true })
  })

  it('answers a question with the picked option', () => {
    open([], true)
    cleanup()
    receive({ type: 'ask', ask: { id: 'q', tool: 'AskUserQuestion', input: {}, canAlways: false, questions: [{ question: 'Drink?', options: [{ label: 'Tea' }, { label: 'Coffee' }] }] } })
    render(<ClaudeChat id={ID} kind="claude" cwd="/project" onSwitchToTerminal={onSwitch} />)
    expect((screen.getByText('Answer') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByText('Tea'))
    fireEvent.click(screen.getByText('Answer'))
    expect(api.claudeChatAnswer).toHaveBeenCalledWith(ID, 'q', { allow: true, answers: { 'Drink?': 'Tea' } })
  })
})

describe('turns', () => {
  const ran = (n: number): ChatItem => ({ kind: 'tool', id: `t${n}`, name: 'Bash', input: { command: `c${n}` }, status: 'done' })
  it('folds routine steps once the turn is over and keeps the edit and the answer', () => {
    open([
      { kind: 'user', id: 'u', text: 'Fix it' }, ran(1), ran(2), ran(3),
      { kind: 'tool', id: 'e', name: 'Edit', input: { file_path: '/project/src/a.ts', old_string: 'old', new_string: 'new' }, status: 'done' },
      { kind: 'text', id: 'a', text: 'Fixed.' }, { kind: 'end', id: 'end', ms: 2000 },
    ])
    expect(screen.getByText('3 routine steps')).toBeTruthy()
    expect(screen.getByText('ran 3')).toBeTruthy()
    expect(screen.getByText('+1')).toBeTruthy()
    expect(screen.getByText('−1')).toBeTruthy()
    expect(screen.getByText('Edited').closest('details')).toBeNull()
    expect(screen.getByText('Fixed.')).toBeTruthy()
    expect(screen.getByText('Worked 2.0s · 1 file changed')).toBeTruthy()
    // The answer's copy button sits on the same row, to the left of the summary.
    expect(screen.getByText('Worked 2.0s · 1 file changed').previousElementSibling?.getAttribute('title')).toBe('Copy')
  })

  it('keeps what Claude wrote before it was stopped', () => {
    open([ran(1), ran(2), ran(3), { kind: 'text', id: 'a', text: 'Half an answer' }, { kind: 'note', id: 'n', text: 'Stopped' }])
    expect(screen.getByText('Half an answer').closest('details')).toBeNull()
    expect(screen.getByText('Stopped').closest('details')).toBeNull()
  })

  it('keeps a finished answer apart from what comes after it', () => {
    const groups = groupChat([
      { kind: 'text', id: 'a', text: 'Fixed.' }, { kind: 'end', id: 'end', ms: 5 }, { kind: 'note', id: 'n', text: 'Set model' },
    ])
    expect(groups).toMatchObject([{ answer: [{ id: 'a' }], steps: [], ms: 5 }, { answer: [], steps: [{ id: 'n' }] }])
  })
})

it('switches views, keeping the session, and saves the choice', () => {
  open()
  fireEvent.click(screen.getByLabelText('Switch to Terminal'))
  expect(onSwitch).toHaveBeenCalled()
  useClaudeStore.getState().setSessionView('/project', ID, 'terminal')
  expect(useClaudeStore.getState().instances).toEqual([{ id: ID, kind: 'claude', hue: '#fff' }])
  expect(useClaudeChatStore.getState().chats[ID]).toBeUndefined()
  useClaudeStore.getState().setSessionView('/project', ID, 'chat')
  expect(api.sessionSave).toHaveBeenLastCalledWith('/project', { agentSessions: [{ id: ID, kind: 'claude', hue: '#fff', view: 'chat' }] })
})

it('keeps a half-typed draft when switching to the terminal and back', () => {
  open()
  fireEvent.change(box(), { target: { value: 'Half a thought' } })
  useClaudeStore.getState().setSessionView('/project', ID, 'terminal')
  expect(useClaudeChatStore.getState().chats[ID]).toBeUndefined()
  useClaudeStore.getState().setSessionView('/project', ID, 'chat')
  useClaudeChatStore.getState().start('/project', ID, 'claude')
  expect(useClaudeChatStore.getState().chats[ID].draft).toBe('Half a thought')
  expect(useClaudeChatStore.getState().parked).toEqual({})
})

it('forgets the draft when the session is closed', () => {
  open()
  fireEvent.change(box(), { target: { value: 'Never mind' } })
  useClaudeChatStore.getState().drop(ID)
  useClaudeChatStore.getState().start('/project', ID, 'claude')
  expect(useClaudeChatStore.getState().chats[ID].draft).toBe('')
})

it('runs Compact and Clear in the chat', () => {
  open()
  useClaudeStore.getState().compact()
  expect(api.claudeChatSend).toHaveBeenCalledWith(ID, '/compact', [])
  useClaudeStore.getState().clearContext()
  expect(api.claudeChatSend).toHaveBeenCalledWith(ID, '/clear', [])
  expect(api.claudeWrite).not.toHaveBeenCalled()
})
