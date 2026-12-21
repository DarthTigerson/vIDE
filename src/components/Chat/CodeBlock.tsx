import { useEffect, useState } from 'react'
import { loader } from '@monaco-editor/react'
import type * as Monaco from 'monaco-editor'
import '@/lib/monacoLoader'
import { defineMonacoThemes } from '@/monacoThemes'
import { useMonacoThemeId } from '@/lib/useMonacoThemeId'
import { CopyButton } from './BridgeChat'

// Monaco's language for a fence's info string: its id, one of its aliases
// (`bash` → shell) or a file extension (`ts` → typescript).
export function monacoLanguageFor(monaco: typeof Monaco, fence: string): string | null {
  const want = fence.toLowerCase()
  const found = monaco.languages.getLanguages().find((l) =>
    l.id === want
    || l.aliases?.some((a) => a.toLowerCase() === want)
    || l.extensions?.some((e) => e.toLowerCase() === `.${want}`))
  return found?.id ?? null
}

// A fenced code block in Claude's answer: a bar with the language and a copy
// button over the code, coloured by Monaco with the editor's own theme so it
// follows the palette the user picked.
export function CodeBlock({ code, language }: { code: string; language: string }) {
  const theme = useMonacoThemeId()
  const [html, setHtml] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void loader.init().then(async (monaco) => {
      const id = language ? monacoLanguageFor(monaco, language) : null
      if (!id) return
      defineMonacoThemes(monaco)
      // The theme is global to Monaco. An open editor has already set it;
      // with none open, nothing has, and the colours would be Monaco's default.
      if (monaco.editor.getEditors().length === 0) monaco.editor.setTheme(theme)
      const colored = await monaco.editor.colorize(code, id, { tabSize: 2 })
      if (!cancelled) setHtml(colored)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [code, language, theme])

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-border">
      <div className="flex h-7 items-center justify-between border-b border-border bg-tab-bar pl-2.5 pr-1 text-[0.6875rem] text-fg-subtle">
        <span>{language || 'text'}</span>
        <CopyButton text={code} />
      </div>
      {/* `monaco-component` is where Monaco puts its theme's colours as CSS
          variables, so the code sits on the editor's own background. The
          chat's prose styles give inline `code` a background; Markdown clears
          it again for code inside a pre. */}
      <pre className="monaco-component m-0 overflow-x-auto p-2.5" style={{ background: 'var(--vscode-editor-background, var(--color-bg))', color: 'var(--vscode-editor-foreground, var(--color-fg))' }}>
        {html !== null
          // Monaco escapes the code itself; the markup is only its colour spans.
          ? <code dangerouslySetInnerHTML={{ __html: html }} />
          : <code>{code}</code>}
      </pre>
    </div>
  )
}
