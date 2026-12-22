import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const monaco = vi.hoisted(() => ({
  languages: {
    getLanguages: () => [
      { id: 'shell', aliases: ['Shell', 'sh', 'bash'], extensions: ['.sh', '.bash'] },
      { id: 'typescript', aliases: ['TypeScript', 'ts'], extensions: ['.ts', '.tsx'] },
    ],
  },
  editor: {
    defineTheme: vi.fn(),
    getEditors: vi.fn(() => [] as unknown[]),
    setTheme: vi.fn(),
    colorize: vi.fn(async (code: string) => `<span class="mtk5">${code}</span>`),
  },
}))
vi.mock('@monaco-editor/react', () => ({ loader: { init: () => Promise.resolve(monaco), config: vi.fn() } }))

import { CodeBlock, monacoLanguageFor } from '../CodeBlock'
import { useThemeStore, MONACO_THEMES } from '@/stores/themeStore'

beforeEach(() => {
  monaco.editor.setTheme.mockClear()
  monaco.editor.colorize.mockClear()
  monaco.editor.getEditors.mockReturnValue([])
})
afterEach(() => cleanup())

describe('monacoLanguageFor', () => {
  it('finds a language by id, alias or file extension', () => {
    expect(monacoLanguageFor(monaco as any, 'typescript')).toBe('typescript')
    expect(monacoLanguageFor(monaco as any, 'bash')).toBe('shell')
    expect(monacoLanguageFor(monaco as any, 'tsx')).toBe('typescript')
    expect(monacoLanguageFor(monaco as any, 'klingon')).toBeNull()
  })
})

describe('CodeBlock', () => {
  it('shows the language, colours the code with the editor theme and copies only the code', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const { container } = render(<CodeBlock code="npm run rebuild" language="bash" />)
    expect(screen.getByText('bash')).toBeTruthy()
    await waitFor(() => expect(container.querySelector('.mtk5')).toBeTruthy())
    expect(monaco.editor.colorize).toHaveBeenCalledWith('npm run rebuild', 'shell', { tabSize: 2 })
    expect(monaco.editor.setTheme).toHaveBeenCalledWith(MONACO_THEMES[useThemeStore.getState().theme])
    fireEvent.click(screen.getByTitle('Copy'))
    expect(writeText).toHaveBeenCalledWith('npm run rebuild')
  })

  it('leaves the theme to an open editor', async () => {
    monaco.editor.getEditors.mockReturnValue([{}])
    render(<CodeBlock code="const a = 1" language="ts" />)
    await waitFor(() => expect(monaco.editor.colorize).toHaveBeenCalled())
    expect(monaco.editor.setTheme).not.toHaveBeenCalled()
  })

  it('shows plain text for an unknown language', async () => {
    const { container } = render(<CodeBlock code="qapla'" language="klingon" />)
    await new Promise((r) => setTimeout(r, 0))
    expect(monaco.editor.colorize).not.toHaveBeenCalled()
    expect(container.querySelector('pre')?.textContent).toBe("qapla'")
  })
})
