import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Element, ElementContent } from 'hast'
import type { AssistantKind } from '@/types/api'
import type { ChatAsk, ChatImage, ChatItem } from '../../../electron/claudeChatTypes'
import { useClaudeStore } from '@/stores/claudeStore'
import { useClaudeChatStore, type DraftImage } from '@/stores/claudeChatStore'
import { useFontSizeStore } from '@/stores/fontSizeStore'
import { useInstanceFontSizeStore } from '@/stores/instanceFontSizeStore'
import { buildImagePreviewPath } from '@/components/Viewer/paths'
import { COMPACT_PROSE_CLASSES } from '@/components/Viewer/proseClasses'
import { Select } from '@/components/ui/Select'
import { TerminalContextMenu } from '@/components/Terminal/TerminalContextMenu'
import { useEditorStore } from '@/stores/editorStore'
import { CodeBlock } from './CodeBlock'
import { ComposerLight, CopyButton, DiffCard, Icon, Spinner, Step, TextPreview } from './BridgeChat'
import { ClaudeIcon, RockyIcon } from '@/components/ActivityBar/ActivityBar'
import { editDiff, formatDuration, type ToolIcon } from './bridgeToolView'
import { canvasOfStep, changedFiles, countSteps, describeClaudeTool, editsOf, groupChat, isKeptStep, type ToolItem } from './claudeToolView'
import { CanvasChatCard } from './CanvasChatCard'
import { SessionPicker } from './SessionPicker'
import { createFilePathActivateHandler, openUrlInBrowserTab } from './terminalLinks'

const MODES = [
  { value: 'default', label: 'Manual' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'plan', label: 'Plan' },
  { value: 'auto', label: 'Auto' },
]
// What Claude takes: anything larger is refused, so it is stopped here.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const ICON_BUTTON = 'flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-white/5 hover:text-fg'
// A step folds only when that saves something.
const MIN_FOLDED = 3

// Each kind of step has its colour; edits are green (tone 'ok'). What Claude says
// and its other tools take the session's own colour, set on the panel.
const SESSION_COLOR = 'var(--chat-session)'
const STEP_COLOR: Partial<Record<ToolIcon, string>> = { read: 'var(--chat-look)', search: 'var(--chat-look)', run: 'rgb(var(--color-accent))' }

const openPath = createFilePathActivateHandler()

const LINE = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }
const Glyph = ({ d }: { d: string }) => <svg width="0.9375rem" height="0.9375rem" viewBox="0 0 24 24" {...LINE}><path d={d} /></svg>
const CLIP = 'M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a1.7 1.7 0 0 1-2.5-2.500L14.500 7.500'
const CROSS = 'M6 6l12 12M18 6 6 18'
const ARROW_DOWN = 'M12 5v14M6 13l6 6 6-6'
const SLIDERS = 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4'
const TERMINAL = 'm5 17 5-5-5-5M12 19h7'

// All the text under a markdown (hast) node.
function textOf(node: ElementContent | Element): string {
  if (node.type === 'text') return node.value
  return 'children' in node ? node.children.map(textOf).join('') : ''
}

const Markdown = memo(function Markdown({ children }: { children: string }) {
  return (
    <div className={`${COMPACT_PROSE_CLASSES} px-0! py-0! select-text break-words [&>:last-child]:mb-0 [&_pre_code]:rounded-none [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:my-2 [&_table]:block [&_table]:overflow-x-auto [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ node }) => {
            const code = node?.children.find((c): c is Element => c.type === 'element' && c.tagName === 'code')
            const lang = (code?.properties.className as string[] | undefined)?.find((c) => c.startsWith('language-'))?.slice('language-'.length) ?? ''
            return <CodeBlock code={code ? textOf(code).replace(/\n$/, '') : ''} language={lang} />
          },
          // Never a navigation: that would replace vIDE itself.
          a: ({ href = '', children }) => (
            <a href={href} onClick={(e) => {
              e.preventDefault()
              if (/^https?:/i.test(href)) openUrlInBrowserTab(href)
              else if (href) void openPath(e.nativeEvent, decodeURI(href))
            }}>{children}</a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
})

function openImage(path: string) {
  useEditorStore.getState().openTab({ path: buildImagePreviewPath(path), content: '', dirty: false })
}

function Picture({ image, className }: { image: ChatImage; className: string }) {
  return (
    <button type="button" onClick={() => openImage(image.path)} title={image.name ?? 'Open image'} className="min-w-0 text-left">
      <img src={image.thumb} alt={image.name ?? ''} className={`rounded-md border border-border bg-panel object-contain transition-colors hover:border-accent ${className}`} />
      {image.width > 0 && <span className="mt-0.5 block text-[0.6875rem] text-fg-muted">{image.width} × {image.height}</span>}
    </button>
  )
}

// Shortens the folder, never the file name.
function PathChip({ path, range, onOpen }: { path: string; range?: string; onOpen?: () => void }) {
  const cut = path.lastIndexOf('/') + 1
  const content = <><span className="truncate text-fg-muted">{path.slice(0, cut)}</span><span className="max-w-full shrink-0 truncate">{path.slice(cut)}</span>{range && <span className="shrink-0 text-fg-muted">{range}</span>}</>
  const look = 'flex min-w-0 rounded-sm border border-border bg-panel px-1.5 py-px font-mono text-[0.6875rem] text-fg'
  return onOpen
    ? <button type="button" onClick={onOpen} className={`${look} hover:border-accent`}>{content}</button>
    : <span className={look}>{content}</span>
}

const MAX_SHOWN_IMAGES = 2

const ToolStep = memo(function ToolStep({ item, cwd, waiting }: { item: ToolItem; cwd: string; waiting: boolean }) {
  const [open, setOpen] = useState(false)
  const [allImages, setAllImages] = useState(false)
  const view = describeClaudeTool(item.name, item.input, cwd)
  const edits = editsOf(item.name, item.input)
  const changed = edits.map((e) => editDiff(e.oldString, e.newString))
  const running = item.status === 'running'
  const failed = item.status === 'error'
  const file = typeof item.input.file_path === 'string' ? item.input.file_path : undefined
  const images = item.images ?? []
  const shown = allImages ? images : images.slice(0, MAX_SHOWN_IMAGES)
  const canvas = canvasOfStep(item)
  return (
    <Step
      tone={waiting ? 'warn' : failed ? 'err' : !running && view.icon === 'edit' ? 'ok' : 'muted'}
      color={waiting || failed || view.icon === 'edit' ? undefined : STEP_COLOR[view.icon] ?? SESSION_COLOR}
      node={running && !waiting ? <Spinner /> : <Icon name={failed ? 'x' : view.icon} />}
      pulse={waiting}
    >
      <div className="flex min-h-[1.375rem] min-w-0 items-center gap-2 text-xs">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} title="Details" className="shrink-0 font-medium text-fg hover:text-accent">
          {waiting ? `Wants to ${view.ask}` : running ? view.activeVerb : view.verb}
        </button>
        {view.target && (file
          ? <PathChip path={view.target} range={view.range} onOpen={() => void openPath(new MouseEvent('click'), file)} />
          : <span className="truncate text-fg-muted">{view.target}</span>)}
        {!waiting && !failed && changed.length > 0 && (
          <span className="ml-auto shrink-0 font-mono text-[0.75rem]">
            <span style={{ color: 'var(--git-added)' }}>+{changed.reduce((n, d) => n + d.added, 0)}</span>{' '}
            <span style={{ color: 'var(--git-deleted)' }}>−{changed.reduce((n, d) => n + d.removed, 0)}</span>
          </span>
        )}
        {(waiting || failed) && (
          <span className="ml-auto shrink-0 text-[0.75rem]" style={{ color: `var(${failed ? '--git-deleted' : '--git-modified'})` }}>
            {failed ? 'failed' : 'waiting for you'}
          </span>
        )}
      </div>
      {open ? (
        <>
          <TextPreview text={typeof item.input.command === 'string' ? `$ ${item.input.command}` : JSON.stringify(item.input, null, 2)} />
          {item.result && <TextPreview text={item.result} tone={failed ? 'err' : undefined} />}
        </>
      ) : (
        <>
          {!waiting && !failed && edits.map((e, i) => <DiffCard key={i} {...e} />)}
          {failed && item.result && <TextPreview text={item.result} tone="err" />}
        </>
      )}
      {canvas && <CanvasChatCard id={canvas.id} version={canvas.version} />}
      {shown.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-start gap-3">
          {shown.map((image, i) => <Picture key={i} image={image} className="max-h-40 max-w-60" />)}
          {images.length > shown.length && (
            <button type="button" onClick={() => setAllImages(true)} className="rounded-md border border-border px-2 py-1 text-xs text-fg-muted hover:text-fg">
              +{images.length - shown.length} more
            </button>
          )}
        </div>
      )}
    </Step>
  )
})

function ChatStep({ item, cwd, asks }: { item: ChatItem; cwd: string; asks: ChatAsk[] }) {
  if (item.kind === 'tool') return <ToolStep item={item} cwd={cwd} waiting={item.status === 'running' && isAskedAbout(item, asks)} />
  if (item.kind === 'thinking') {
    return (
      <Step tone="accent" node={<Icon name="spark" />}>
        {item.text.trim()
          ? <details className="text-xs text-fg-muted"><summary className="min-h-[1.375rem] cursor-pointer leading-[1.375rem] text-fg">Thought</summary><p className="whitespace-pre-wrap">{item.text}</p></details>
          : <div className="min-h-[1.375rem] text-xs leading-[1.375rem]">Thought</div>}
      </Step>
    )
  }
  if (item.kind === 'text') return <Step tone="muted" color={SESSION_COLOR} node={<Icon name="dot" />}><div className="[&_*]:text-xs!"><Markdown>{item.text}</Markdown></div></Step>
  if (item.kind === 'note') {
    return (
      <Step tone={item.tone === 'error' ? 'err' : item.tone ?? 'muted'} node={<Icon name={item.tone === 'error' ? 'x' : item.tone ? 'check' : 'dot'} />}>
        <div className="select-text whitespace-pre-wrap break-words text-xs leading-[1.375rem] text-fg-muted">{item.text}</div>
      </Step>
    )
  }
  return null
}

// The request doesn't name its call in what we keep, so match on what it asks to run.
function isAskedAbout(item: ToolItem, asks: ChatAsk[]): boolean {
  return asks.some((a) => a.tool === item.name && (a.input.command ?? a.input.file_path) === (item.input.command ?? item.input.file_path))
}

// Shown while the user has scrolled up to read. The dot is a scroll gauge: at
// 12 o'clock at the end, going anticlockwise as the user reads further up, and
// round to 12 again at the top, trailed by an arc. It pulses once more of the
// conversation arrives below.
function JumpToEnd({ list, items, live, onJump }: { list: RefObject<HTMLDivElement | null>; items: ChatItem[]; live: string; onJump: () => void }) {
  // 0 at the end, 1 at the top.
  const [up, setUp] = useState(0)
  const [fresh, setFresh] = useState(false)

  const measure = useCallback((): number => {
    const el = list.current
    if (!el) return 0
    const max = el.scrollHeight - el.clientHeight
    const away = max - el.scrollTop
    const next = max > 0 && away >= 40 ? Math.min(1, away / max) : 0
    setUp(next)
    if (next === 0) setFresh(false)
    return next
  }, [list])

  useEffect(() => {
    const el = list.current
    if (!el) return
    el.addEventListener('scroll', measure, { passive: true })
    return () => el.removeEventListener('scroll', measure)
  }, [list, measure])

  // The chat has already followed new output if the user was at the end, so
  // still being away means it landed out of sight.
  useEffect(() => {
    if (measure() > 0) setFresh(true)
  }, [items, live, measure])
  // Not for what was there before the button first showed.
  useEffect(() => { measure(); setFresh(false) }, [measure])

  const shown = up > 0
  const turned = up * 360
  return (
    <button
      type="button"
      title="Jump to latest"
      aria-label="Jump to latest"
      tabIndex={shown ? 0 : -1}
      onClick={onJump}
      className={[
        'absolute bottom-3 right-3 grid h-8 w-8 place-items-center rounded-full border bg-popover shadow-lg shadow-black/40 transition-[opacity,transform,color,border-color] duration-200',
        shown ? '' : 'pointer-events-none translate-y-1.5 scale-90 opacity-0',
        fresh ? 'border-accent/55 text-accent' : 'border-border text-fg-muted hover:text-fg',
      ].join(' ')}
    >
      {fresh && <span aria-hidden className="pointer-events-none absolute -inset-px animate-ping rounded-full border border-accent/60" />}
      <span
        aria-hidden
        className="pointer-events-none absolute -inset-1 rounded-full text-accent opacity-85"
        style={{
          background: `conic-gradient(from ${-turned}deg, currentColor 0deg ${turned}deg, transparent ${turned}deg)`,
          // Relative to the ring's own size: the button is in rem, which follows
          // the text size, so a fixed px hole can swallow the whole ring.
          mask: 'radial-gradient(closest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px))',
        }}
      />
      {/* Same box as the arc, so the dot rides on it whatever the text size. */}
      <span aria-hidden className="pointer-events-none absolute -inset-1" style={{ transform: `rotate(${-turned}deg)` }}>
        <span className="absolute left-1/2 top-px h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-panel" />
      </span>
      <Glyph d={ARROW_DOWN} />
    </button>
  )
}

const Turn = memo(function Turn({ group, cwd, live, asks }: {
  group: Extract<ReturnType<typeof groupChat>[number], { kind: 'turn' }>
  cwd: string
  live: boolean
  asks: ChatAsk[]
}) {
  const { steps, answer, ms } = group
  const folded = live ? [] : steps.filter((i) => !isKeptStep(i))
  const fold = folded.length >= MIN_FOLDED
  const shown = fold ? steps.filter(isKeptStep) : steps
  const step = (item: ChatItem) => <ChatStep key={item.id} item={item} cwd={cwd} asks={asks} />
  const files = changedFiles(steps)
  const text = answer.map((i) => (i.kind === 'text' ? i.text : '')).join('\n\n')
  const summary = [ms !== undefined && `Worked ${formatDuration(ms)}`, files > 0 && `${files} ${files === 1 ? 'file' : 'files'} changed`].filter(Boolean).join(' · ')
  return (
    <div className="flex flex-col gap-2.5 self-stretch">
      {fold && (
        <details className="rounded-lg border border-border px-2.5 py-1.5">
          <summary className="cursor-pointer text-xs text-fg-muted hover:text-fg">
            <span className="align-middle">{folded.length} routine steps</span>
            {countSteps(folded).map(({ icon, label }) => (
              <span key={icon} className="ml-3 inline-flex items-center gap-1 whitespace-nowrap align-middle">
                <span style={{ color: STEP_COLOR[icon] }}><Icon name={icon} /></span>{label}
              </span>
            ))}
          </summary>
          <div className="mt-2 flex flex-col">{folded.map(step)}</div>
        </details>
      )}
      {shown.length > 0 && <div className="flex flex-col">{shown.map(step)}</div>}
      {text && <div className="text-sm text-fg"><Markdown>{text}</Markdown></div>}
      {/* One row under the answer: its copy button, then how long the turn took. */}
      {!live && (text || summary) && (
        <div className="-mt-1.5 flex items-center gap-2 text-[0.75rem] text-fg-muted">
          {text && <CopyButton text={text} />}
          {summary && <span>{summary}</span>}
        </div>
      )}
    </div>
  )
})

function Questions({ ask, onAnswer, onDismiss }: { ask: ChatAsk; onAnswer: (answers: Record<string, string>) => void; onDismiss: () => void }) {
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [other, setOther] = useState<Record<string, string>>({})
  const questions = ask.questions ?? []
  const valueOf = (q: string) => [...(picked[q] ?? []), other[q]?.trim()].filter(Boolean).join(', ')
  return (
    <>
      <div className="flex max-h-80 flex-col gap-3 overflow-y-auto">
        {questions.map((q) => (
          <fieldset key={q.question}>
            <legend className="mb-1.5 text-sm font-medium text-fg">{q.question}</legend>
            <div className="flex flex-col gap-1.5">
              {q.options.map((o) => {
                const on = picked[q.question]?.includes(o.label) ?? false
                return (
                  <button
                    key={o.label}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setPicked((p) => ({ ...p, [q.question]: q.multiSelect ? (on ? p[q.question].filter((l) => l !== o.label) : [...(p[q.question] ?? []), o.label]) : [o.label] }))
                      if (!q.multiSelect) setOther((p) => ({ ...p, [q.question]: '' }))
                    }}
                    className={`rounded-md border px-2.5 py-1.5 text-left text-xs ${on ? 'border-accent bg-accent/10 text-fg' : 'border-border text-fg hover:bg-white/5'}`}
                  >
                    <span className="font-medium">{o.label}</span>
                    {o.description && <span className="block text-fg-muted">{o.description}</span>}
                  </button>
                )
              })}
              <input
                value={other[q.question] ?? ''}
                onChange={(e) => {
                  const { value } = e.target
                  setOther((p) => ({ ...p, [q.question]: value }))
                  if (!q.multiSelect) setPicked((p) => ({ ...p, [q.question]: [] }))
                }}
                placeholder="Something else…"
                aria-label={`Other answer: ${q.question}`}
                className="rounded-md border border-border bg-bg px-2.5 py-1.5 text-xs text-fg outline-hidden focus:border-accent/60"
              />
            </div>
          </fieldset>
        ))}
      </div>
      <div className="mt-2.5 flex gap-1.5">
        <AskButton main disabled={questions.some((q) => !valueOf(q.question))} onClick={() => onAnswer(Object.fromEntries(questions.map((q) => [q.question, valueOf(q.question)])))}>Answer</AskButton>
        <AskButton onClick={onDismiss}>Skip</AskButton>
      </div>
    </>
  )
}

function AskButton({ main, disabled, onClick, children }: { main?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`h-7 rounded-md px-3 text-xs disabled:opacity-40 ${main ? 'font-semibold text-on-accent' : 'border border-border text-fg-muted hover:text-fg'}`}
      style={main ? { background: 'var(--git-modified)' } : undefined}
    >
      {children}
    </button>
  )
}

// Pinned above the message box, so a request can't scroll out of sight.
function AskPanel({ id, ask, more, cwd }: { id: string; ask: ChatAsk; more: number; cwd: string }) {
  const { answer } = useClaudeChatStore.getState()
  const view = describeClaudeTool(ask.tool, ask.input, cwd)
  const edits = editsOf(ask.tool, ask.input)
  const plan = typeof ask.input.plan === 'string' ? ask.input.plan : null
  const allow = (always = false) => answer(id, ask.id, { allow: true, always })
  return (
    <div role="group" aria-label="Claude is waiting for you" className="mx-2.5 rounded-xl border bg-panel p-3" style={{ borderColor: 'var(--git-modified)' }}>
      {ask.questions ? (
        <Questions key={ask.id} ask={ask} onAnswer={(answers) => answer(id, ask.id, { allow: true, answers })} onDismiss={() => answer(id, ask.id, { allow: false, message: 'The user skipped the question.' })} />
      ) : (
        <>
          <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-fg">
            <span className="shrink-0">Claude wants to {view.ask}</span>
            {ask.tool !== 'Bash' && view.target && <PathChip path={view.target} />}
          </div>
          <div className="max-h-72 overflow-y-auto">
            {plan ? <div className="mt-2"><Markdown>{plan}</Markdown></div>
              : edits.length > 0 ? edits.map((e, i) => <DiffCard key={i} {...e} />)
              : typeof ask.input.command === 'string' ? <pre className="mt-1.5 select-text whitespace-pre-wrap break-all rounded-lg border border-border bg-bg px-2.5 py-1.5 font-mono text-[0.75rem] text-fg">$ {ask.input.command}</pre>
              : <TextPreview text={typeof ask.input.content === 'string' ? ask.input.content : JSON.stringify(ask.input, null, 2)} />}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <AskButton main onClick={() => allow()}>Allow</AskButton>
            {ask.canAlways && <AskButton onClick={() => allow(true)}>Always allow</AskButton>}
            <AskButton onClick={() => answer(id, ask.id, { allow: false })}>Deny</AskButton>
            {more > 0 && <span className="ml-auto text-xs text-fg-muted">{more} more waiting</span>}
          </div>
        </>
      )}
    </div>
  )
}

async function readImages(files: File[]): Promise<DraftImage[]> {
  return Promise.all(files.map(async (file) => {
    const image = { id: crypto.randomUUID(), name: file.name || 'Pasted image', mediaType: file.type, size: file.size, data: '' }
    if (!IMAGE_TYPES.includes(file.type)) return { ...image, error: 'Claude takes PNG, JPEG, GIF and WebP' }
    if (file.size > MAX_IMAGE_BYTES) return { ...image, error: `${(file.size / 1024 / 1024).toFixed(1)} MB is over the 5 MB limit` }
    const bytes = new Uint8Array(await file.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return { ...image, data: btoa(binary) }
  }))
}

const imageFiles = (list: FileList) => [...list].filter((f) => f.type.startsWith('image/'))

// onSend: the list jumps back to the end, even if the user had scrolled up.
function Composer({ id, busy, onSend }: { id: string; busy: boolean; onSend: () => void }) {
  const chat = useClaudeChatStore((s) => s.chats[id])
  const { send, control, update } = useClaudeChatStore.getState()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [picked, setPicked] = useState(0)
  const [menuClosed, setMenuClosed] = useState(false)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const focusToken = useClaudeStore((s) => s.focusToken)
  const { draft, images, info } = chat

  // Up/Down walk through earlier messages, as in Claude Code's terminal: `at`
  // is the one shown, `saved` what was typed before the walk began.
  const [recall, setRecall] = useState<{ at: number; saved: string } | null>(null)
  const sent = useMemo(
    () => chat.items.flatMap((i) => (i.kind === 'user' && i.text.trim() ? [i.text] : [])),
    [chat.items],
  )

  const setDraft = (text: string) => {
    update(id, { draft: text })
    setPicked(0)
    setMenuClosed(false)
    setRecall(null)
  }
  const showRecalled = (at: number | null, saved: string) => {
    setRecall(at === null ? null : { at, saved })
    update(id, { draft: at === null ? saved : sent[at] })
    // A recalled /command is being browsed, not typed: no command menu.
    setMenuClosed(true)
  }
  const add = async (files: File[]) => {
    const added = await readImages(files)
    update(id, (c) => ({ images: [...c.images, ...added] }))
  }

  // Text sent here from the editor (Cmd+L, Explain, a screenshot's path).
  useEffect(() => {
    const { pendingInjection: text, injectionFollowUp: then, consumeInjection } = useClaudeStore.getState()
    if (text) {
      const { draft: current } = useClaudeChatStore.getState().chats[id]
      if (then?.submit && !current.trim() && !busy) {
        onSend()
        send(id, text)
      } else update(id, { draft: [current, text, then?.paste].filter(Boolean).join('\n') })
      consumeInjection()
    }
    textRef.current?.focus()
    // busy is read when something arrives, it must not trigger this
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusToken, id])

  useLayoutEffect(() => {
    const el = textRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [draft])

  const blocked = images.some((i) => i.error)
  const canSend = !blocked && chat.loaded && !chat.exited && (!!draft.trim() || images.length > 0)
  const submit = () => {
    if (!canSend) return
    setRecall(null)
    onSend()
    send(id, draft, images)
    update(id, { draft: '', images: [] })
  }

  const typed = /^\/\S*$/.test(draft) ? draft.slice(1).toLowerCase() : null
  const matches = useMemo(
    () => (typed === null ? [] : (info.commands ?? []).filter((c) => c.name.toLowerCase().includes(typed))
      .sort((a, b) => Number(b.name.toLowerCase().startsWith(typed)) - Number(a.name.toLowerCase().startsWith(typed))).slice(0, 8)),
    [typed, info.commands],
  )
  const menu = !menuClosed && matches.length > 0

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (menu && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setPicked((p) => (p + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
    } else if (menu && (e.key === 'Tab' || (e.key === 'Enter' && matches[picked].name.toLowerCase() !== typed)) && !e.shiftKey) {
      e.preventDefault()
      setDraft(`/${matches[picked].name} `)
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      // Only from the box's first line (Up) or last line (Down), so arrows
      // still move the caret inside a message of several lines.
      const el = e.currentTarget as HTMLTextAreaElement
      const up = e.key === 'ArrowUp'
      const caret = el.selectionStart
      const edge = el.selectionStart === el.selectionEnd && !(up ? el.value.slice(0, caret) : el.value.slice(caret)).includes('\n')
      if (!edge) return
      if (up) {
        const at = (recall ? recall.at : sent.length) - 1
        if (at < 0) return
        e.preventDefault()
        showRecalled(at, recall ? recall.saved : draft)
      } else if (recall) {
        e.preventDefault()
        const at = recall.at + 1
        showRecalled(at < sent.length ? at : null, recall.saved)
      }
    } else if (e.key === 'Escape') {
      // As in the terminal: Escape stops Claude.
      if (menu) setMenuClosed(true)
      else if (busy) control(id, { action: 'interrupt' })
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    } else if (e.key === 'Tab' && e.shiftKey) {
      // Also as in the terminal: the next permission mode.
      e.preventDefault()
      const at = MODES.findIndex((m) => m.value === info.mode)
      control(id, { action: 'mode', mode: MODES[(at + 1) % MODES.length].value })
    }
  }

  const model = info.models?.find((m) => info.model?.includes(m.value))?.value
  const models = [...(model ? [] : [{ value: '', label: info.model ?? 'Default model' }]), ...(info.models ?? []).map(({ value, label }) => ({ value, label }))]
  const mode = info.mode ?? 'default'
  const modes = MODES.some((m) => m.value === mode) ? MODES : [...MODES, { value: mode, label: mode }]
  const pct = info.contextTokens && info.contextWindow ? Math.min(100, Math.round((info.contextTokens / info.contextWindow) * 100)) : null

  return (
    <form
      className="relative p-2.5"
      onSubmit={(e) => { e.preventDefault(); submit() }}
      onPaste={(e: ClipboardEvent) => {
        const files = imageFiles(e.clipboardData.files)
        if (!files.length) return
        e.preventDefault()
        void add(files)
      }}
    >
      {menu && (
        <div role="listbox" aria-label="Commands" className="absolute inset-x-2.5 bottom-full z-10 max-h-64 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-2xl shadow-black/50">
          {matches.map((c, i) => (
            <button key={c.name} type="button" role="option" aria-selected={i === picked} onMouseDown={(e) => e.preventDefault()} onClick={() => setDraft(`/${c.name} `)}
              className={`flex w-full gap-3 rounded-sm px-2 py-1.5 text-left text-xs ${i === picked ? 'bg-accent/10' : 'hover:bg-white/5'}`}>
              <span className="shrink-0 font-mono text-fg">/{c.name}</span><span className="truncate text-fg-muted">{c.description}</span>
            </button>
          ))}
        </div>
      )}
      <div className="relative rounded-xl border border-border bg-panel focus-within:border-accent/60">
        <ComposerLight state={busy && chat.asks.length === 0 ? { kind: 'sweep', promptDone: false, label: 'Working' } : null} />
        {images.length > 0 && (
          <div className="flex max-h-28 flex-col gap-1 overflow-y-auto p-1.5 pb-0">
            {images.map((image) => (
              <div key={image.id} className="flex items-center gap-2 rounded-lg border bg-bg px-2 py-1 text-xs" style={{ borderColor: image.error ? 'var(--git-deleted)' : 'var(--color-border)' }}>
                {!image.error && <img src={`data:${image.mediaType};base64,${image.data}`} alt="" className="h-8 w-12 rounded-sm object-contain" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-fg">{image.name}</div>
                  <div className="truncate" style={{ color: image.error ? 'var(--git-deleted)' : 'var(--color-fg-muted)' }}>{image.error ?? `${Math.ceil(image.size / 1024)} KB`}</div>
                </div>
                <button type="button" title="Remove" aria-label={`Remove ${image.name}`} className={ICON_BUTTON} onClick={() => update(id, { images: images.filter((i) => i.id !== image.id) })}><Glyph d={CROSS} /></button>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={textRef}
          value={draft}
          rows={2}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label="Message Claude"
          placeholder="Message Claude, / for commands"
          className="block max-h-60 w-full resize-none bg-transparent px-3 pb-1 pt-2.5 text-sm text-fg outline-hidden"
        />
        <div className="flex items-center gap-1.5 px-2 pb-2 pt-1">
          <input ref={fileRef} type="file" multiple hidden accept={IMAGE_TYPES.join(',')} onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = '' }} />
          <button type="button" title="Attach image" aria-label="Attach image" className={ICON_BUTTON} onClick={() => fileRef.current?.click()}><Glyph d={CLIP} /></button>
          <button type="button" title="Mode and model" aria-label="Mode and model" aria-expanded={settingsOpen} className={`${ICON_BUTTON} @sm:hidden`} onClick={() => setSettingsOpen((o) => !o)}><Glyph d={SLIDERS} /></button>
          <div className={`gap-1.5 @sm:static @sm:flex @sm:border-0 @sm:bg-transparent @sm:p-0 @sm:shadow-none ${settingsOpen ? 'absolute bottom-11 left-2 z-10 flex flex-col rounded-lg border border-border bg-popover p-2 shadow-2xl shadow-black/50 @sm:flex-row' : 'hidden'}`}>
            <div className="max-w-36">
              <Select chip ariaLabel="Permission mode" value={mode} options={modes} onChange={(next) => next !== mode && control(id, { action: 'mode', mode: next })} />
            </div>
            <div className="max-w-40">
              <Select chip ariaLabel="Model" value={model ?? ''} options={models} onChange={(next) => next !== (model ?? '') && control(id, { action: 'model', model: next })} />
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {pct !== null && <span className="text-xs tabular-nums" title="Context used" style={{ color: pct >= 70 ? 'var(--git-modified)' : 'var(--color-fg-muted)' }}>{pct}%</span>}
            {busy && (
              <button type="button" onClick={() => control(id, { action: 'interrupt' })} aria-label="Stop" title="Stop" className="flex h-7 w-7 items-center justify-center rounded-md bg-fg">
                <span className="h-2.5 w-2.5 rounded-[2px] bg-on-accent" />
              </button>
            )}
            {(!busy || canSend) && (
              <button type="submit" aria-label="Send" title="Send" disabled={!canSend} className="flex h-7 w-7 items-center justify-center rounded-md bg-accent text-on-accent disabled:opacity-30">
                <Glyph d="M12 19V5M5 12l7-7 7 7" />
              </button>
            )}
          </div>
        </div>
      </div>
    </form>
  )
}

// A Claude session drawn by vIDE instead of by Claude Code's own terminal UI.
// The right-click menu and the header button switch back to the terminal.
export function ClaudeChat({ id, kind, cwd, onSwitchToTerminal }: { id: string; kind: AssistantKind; cwd: string; onSwitchToTerminal: () => void }) {
  const chat = useClaudeChatStore((s) => s.chats[id])
  const busy = useClaudeStore((s) => s.busyByInstance[id] ?? false)
  const hue = useClaudeStore((s) => s.instances.find((i) => i.id === id)?.hue)
  const title = useClaudeStore((s) => s.instances.find((i) => i.id === id)?.name ?? s.titleByInstance[id])
  const globalSize = useFontSizeStore((s) => s.fontSize)
  const ownSize = useInstanceFontSizeStore((s) => s.overrides[id])
  const scrollRef = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const [menu, setMenu] = useState<{ x: number; y: number; selection: string } | null>(null)
  const [dragging, setDragging] = useState(false)
  const closeMenu = useCallback(() => setMenu(null), [])
  const groups = useMemo(() => groupChat(chat?.items ?? []), [chat?.items])

  // Follow the conversation, unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el && atEnd.current) el.scrollTop = el.scrollHeight
  }, [chat?.items, chat?.live, chat?.asks, chat?.picking])

  // Sending a message follows the conversation again, as in other chat apps.
  const followEnd = useCallback(() => {
    atEnd.current = true
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [])

  // The jump button glides there; following resumes once the scroll lands.
  const jumpToEnd = useCallback(() => {
    const el = scrollRef.current
    el?.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' })
  }, [])

  // Also when the pane is resized, or the message box grows into the list.
  const hasChat = !!chat && !chat.picking
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => { if (atEnd.current) el.scrollTop = el.scrollHeight })
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasChat])

  if (!chat) return null

  // CmdOrCtrl+=/-/0 zoom just this panel, like the terminal view; with Shift
  // they pass through to the app-wide zoom.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return
    const size = useInstanceFontSizeStore.getState()
    if (e.key === '=' || e.key === '+') size.increase(id)
    else if (e.key === '-' || e.key === '_') size.decrease(id)
    else if (e.key === '0') size.reset(id)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const onDrop = (e: DragEvent) => {
    setDragging(false)
    const files = imageFiles(e.dataTransfer.files)
    if (!files.length) return
    e.preventDefault()
    e.stopPropagation()
    void readImages(files).then((added) => useClaudeChatStore.getState().update(id, (c) => ({ images: [...c.images, ...added] })))
  }

  const last = groups[groups.length - 1]
  const waiting = busy && !chat.live && chat.asks.length === 0 && !chat.items.some((i) => i.kind === 'tool' && i.status === 'running')

  return (
    <div
      // Everything inside is sized in rem, which follows the app-wide size;
      // zoom adds this panel's own on top.
      style={{ zoom: (ownSize ?? globalSize) / globalSize, '--chat-session': hue ?? 'rgb(var(--color-accent))' } as CSSProperties}
      tabIndex={-1}
      className={`@container flex h-full flex-col outline-hidden ${dragging ? 'bg-white/5' : ''}`}
      onKeyDown={onKeyDown}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      onContextMenu={(e) => {
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY, selection: window.getSelection()?.toString() ?? '' })
      }}
    >
      {chat.picking ? <SessionPicker id={id} kind={kind} cwd={cwd} /> : <>
      <div className="flex items-center gap-2.5 border-b border-border px-3 py-2">
        <span className="shrink-0">{kind === 'rocky' ? <RockyIcon color={hue} /> : <ClaudeIcon color={hue} />}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[0.8125rem] font-semibold text-fg">{title || 'New conversation'}</div>
          <div className="text-[0.75rem] text-fg-muted">{kind === 'rocky' ? 'Rocky Code' : 'Claude'}</div>
        </div>
        <button type="button" title="Switch to Terminal" aria-label="Switch to Terminal" className={ICON_BUTTON} onClick={onSwitchToTerminal}><Glyph d={TERMINAL} /></button>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          className="flex flex-1 flex-col gap-4 overflow-y-auto p-3"
          onScroll={(e) => {
            const el = e.currentTarget
            atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
          }}
        >
          {!chat.loaded && <p className="m-auto text-xs text-fg-muted">Starting Claude…</p>}
          {chat.loaded && groups.length === 0 && !chat.exited && <p className="m-auto text-xs text-fg-muted">Ask Claude about this project</p>}
          {groups.map((group) => {
            if (group.kind === 'turn') {
              const live = busy && group === last
              return <Turn key={group.id} group={group} cwd={cwd} live={live} asks={live ? chat.asks : NO_ASKS} />
            }
            if (group.kind === 'compacted') {
              return <div key={group.id} className="flex items-center gap-2 text-xs text-fg-muted"><span className="h-px flex-1 bg-border" />Context compacted<span className="h-px flex-1 bg-border" /></div>
            }
            const { item } = group
            // Copy sits under the bubble, as in Bridge chat. Picture-only messages have no text to copy.
            return (
              <div key={item.id} className="max-w-[88%] self-end">
                {/* On the editor's background, like code blocks (see CodeBlock: `monaco-component`
                  carries Monaco's theme colours; its font rule is undone). The accent outline
                  marks the message as the user's. */}
              <div
                className="monaco-component rounded-[14px] rounded-br-[4px] border border-accent/45 px-3 py-2 font-[inherit]! text-sm text-fg"
                style={{ background: 'var(--vscode-editor-background, var(--color-bg))' }}
              >
                  {item.images?.map((image, i) => <div key={i} className="mb-1.5"><Picture image={image} className="max-h-24 max-w-36" /></div>)}
                  <div className="select-text whitespace-pre-wrap break-words">{item.text}</div>
                </div>
                {item.text.trim() && <div className="mt-1 flex justify-end"><CopyButton text={item.text} /></div>}
              </div>
            )
          })}
          {chat.live && <div className="text-sm text-fg"><Markdown>{chat.live}</Markdown></div>}
          {waiting && <div role="status" className="text-xs"><span className="bridge-shimmer font-medium">Working</span></div>}
          {chat.exited && (
            <div role="alert" className="rounded-lg border px-3 py-2 text-xs text-fg" style={{ borderColor: 'var(--git-deleted)' }}>
              <p className="select-text whitespace-pre-wrap break-words">{chat.exited}</p>
              <div className="mt-2 flex gap-1.5">
                <AskButton onClick={() => useClaudeChatStore.getState().start(cwd, id, kind, true)}>Restart</AskButton>
                <AskButton onClick={onSwitchToTerminal}>Switch to Terminal</AskButton>
              </div>
            </div>
          )}
        </div>
        <JumpToEnd list={scrollRef} items={chat.items} live={chat.live} onJump={jumpToEnd} />
      </div>
      {chat.asks[0] && <AskPanel id={id} ask={chat.asks[0]} more={chat.asks.length - 1} cwd={cwd} />}
      <Composer id={id} busy={busy} onSend={followEnd} />
      </>}
      {menu && (
        <TerminalContextMenu
          x={menu.x}
          y={menu.y}
          selection={menu.selection}
          onPaste={(text) => useClaudeChatStore.getState().update(id, (c) => ({ draft: c.draft + text }))}
          copyPasteOnly
          switchView={{ label: 'Switch to Terminal', onClick: onSwitchToTerminal }}
          onClose={closeMenu}
        />
      )}
    </div>
  )
}

const NO_ASKS: ChatAsk[] = []
