import { describe, it, expect, afterEach } from 'vitest'
import { useCallback, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { useTypeToSearch } from '../useTypeToSearch'
import { useNativeViewCoverStore } from '@/lib/nativeViewCover'

function Panel({ name, closed = false }: { name: string; closed?: boolean }) {
  const area = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(!closed)
  useTypeToSearch(area, input, useCallback(() => flushSync(() => setOpen(true)), []))
  return <div ref={area}><button>{name} row</button>{open && <input ref={input} aria-label={name} />}</div>
}

afterEach(cleanup)
const type = (key = 'a', init = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init })
const field = (name: string) => screen.getByRole('textbox', { name })

describe('useTypeToSearch', () => {
  it('goes to the panel opened last, then to the one clicked', () => {
    render(<><Panel name="one" /><Panel name="two" /></>)
    type()
    expect(field('two')).toHaveFocus()
    field('two').blur()
    fireEvent.pointerDown(screen.getByText('one row'))
    type()
    expect(field('one')).toHaveFocus()
  })

  it('stops once something else is clicked', () => {
    render(<><Panel name="one" /><p>elsewhere</p></>)
    fireEvent.pointerDown(screen.getByText('elsewhere'))
    type()
    expect(document.body).toHaveFocus()
  })

  it('leaves text fields, terminals and the editor alone', () => {
    render(<><Panel name="one" /><textarea data-testid="t" /><div className="xterm"><button>term</button></div></>)
    for (const el of [screen.getByTestId('t'), screen.getByText('term')]) {
      el.focus()
      type()
      expect(el).toHaveFocus()
    }
  })

  it('ignores shortcuts, space, other keys and keys already handled', () => {
    render(<Panel name="one" />)
    type('a', { metaKey: true })
    type('a', { ctrlKey: true })
    type(' ')
    type('Enter')
    const handled = (e: Event) => e.preventDefault()
    document.body.addEventListener('keydown', handled)
    type('/')
    document.body.removeEventListener('keydown', handled)
    expect(document.body).toHaveFocus()
  })

  it('does nothing under an open dialog', () => {
    render(<Panel name="one" />)
    const release = useNativeViewCoverStore.getState().cover()
    type()
    expect(document.body).toHaveFocus()
    release()
    type()
    expect(field('one')).toHaveFocus()
  })

  it('opens a field that is hidden', () => {
    render(<Panel name="one" closed />)
    type()
    expect(field('one')).toHaveFocus()
  })
})
