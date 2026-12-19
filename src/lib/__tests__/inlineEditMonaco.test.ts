import { beforeEach, describe, it, expect } from 'vitest'
import { isSelectionTooLongForInlineEdit, MAX_SELECTION_CHARS, openInlineEdit, postProcessEditText } from '../inlineEditMonaco'
import { useInlineEditStore } from '@/stores/inlineEditStore'
import { useInlineEditSettingsStore } from '@/stores/inlineEditSettingsStore'

describe('openInlineEdit', () => {
  const target = { startLineNumber: 1, startColumn: 1, endLineNumber: 3, endColumn: 2 }
  const editorWith = (length: number, selection = target) =>
    ({ getSelection: () => selection, getModel: () => ({ getValueLengthInRange: () => length, getLineMaxColumn: () => 2 }) }) as any
  beforeEach(() => {
    useInlineEditStore.getState().reset()
    useInlineEditSettingsStore.setState({ enabled: true })
  })

  it('opens the prompt on the selection', () => {
    const editor = editorWith(MAX_SELECTION_CHARS)
    openInlineEdit(editor)
    expect(useInlineEditStore.getState()).toMatchObject({ status: 'prompting', owner: editor, target })
    expect(isSelectionTooLongForInlineEdit(editor)).toBe(false)
  })

  it('takes whole lines when several are selected, and exactly what is selected in one', () => {
    const opened = (selection: typeof target) => {
      openInlineEdit(editorWith(10, selection))
      return useInlineEditStore.getState().target
    }
    expect(opened({ ...target, startColumn: 2, endColumn: 1 })).toEqual({ ...target, endLineNumber: 2 })
    const within = { startLineNumber: 4, startColumn: 3, endLineNumber: 4, endColumn: 6 }
    expect(opened(within)).toEqual(within)
  })

  it('says why instead when there is too much code', () => {
    const editor = editorWith(MAX_SELECTION_CHARS + 1)
    openInlineEdit(editor)
    expect(useInlineEditStore.getState()).toMatchObject({
      status: 'error', owner: editor, target, errorMessage: 'Too much code for Inline Edit. Select up to 4,000 characters.',
    })
    expect(isSelectionTooLongForInlineEdit(editor)).toBe(true)
  })

  it('does nothing while the setting is off', () => {
    useInlineEditSettingsStore.setState({ enabled: false })
    openInlineEdit(editorWith(10))
    expect(useInlineEditStore.getState().status).toBe('idle')
  })
})

describe('postProcessEditText', () => {
  it('passes through a plain single-line replacement unchanged', () => {
    expect(postProcessEditText('bar()')).toBe('bar()')
  })

  it('preserves a trailing newline for a full-line selection replacement', () => {
    expect(postProcessEditText('bar();\n')).toBe('bar();\n')
  })

  it("preserves the first line's leading indentation when there is no leading blank line", () => {
    expect(postProcessEditText('  return a + b;\n  return c;')).toBe('  return a + b;\n  return c;')
  })

  it('strips a leading blank-line run without touching the following line\'s indentation', () => {
    expect(postProcessEditText('\n\n  const x = 1;')).toBe('  const x = 1;')
  })

  it('strips a single leading blank line the same as multiple', () => {
    expect(postProcessEditText('\n  const x = 1;')).toBe('  const x = 1;')
  })

  it('does not treat leading indentation on the first line as a blank-line run', () => {
    // The whole first line is blank-looking ("  ") but has no trailing \n of
    // its own before real content starts on the SAME line — nothing to strip.
    expect(postProcessEditText('  ')).toBe('  ')
  })

  it('extracts a fenced code block, preferring it over surrounding prose', () => {
    expect(postProcessEditText("Here's the fix:\n```ts\nconst y = 2;\n```")).toBe('const y = 2;')
  })

  it('extracts a fenced code block with no language tag', () => {
    expect(postProcessEditText('```\nconst y = 2;\n```')).toBe('const y = 2;')
  })

  it('extracts a fenced block that itself contains a trailing blank line', () => {
    expect(postProcessEditText('```ts\nconst y = 2;\n\n```')).toBe('const y = 2;\n')
  })
})
