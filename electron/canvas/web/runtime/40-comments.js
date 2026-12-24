// vIDE Canvas page runtime: comments, like claude.ai artifact comments. A
// floating panel and pins drawn over the page, in a shadow root so the page's
// CSS cannot break them and they cannot break the page. Hidden until comment
// mode is on: the page URL's hash contains "vide-comments" (the canvas
// toolbar's Comments button toggles it), or window.__videComments.toggle().
//
// Where it runs: only in a top document. A page canvas, and a board/deck
// frame opened full size (it is then the top document, with vide.canvas.frame
// set), get comments, kept per frame. Frames shown inside a board or deck
// viewer (iframes) do not, and the viewer pages themselves say so: pinning on
// a zoomed board would not mean anything.
var vide = window.vide
var MODE = 'vide-comments'
var POLL_MS = 5000

if (window.top !== window) return

var on = false
var comments = []
var lastJson = ''
var showResolved = false
var openThreadId = null
var compose = null // { x, y (document px), anchor }
var host = null
var root = null
var layer = null
var panel = null
var pop = null
var bubble = null
var pollTimer = null
var unsupported = false
var oldCursor = ''

// Colours come from vIDE's own theme (window.__videTheme, sent by the app),
// falling back to its default dark and light palettes. Fonts are set on every
// element: page CSS reaches the host element and would beat :host.
var theme = window.__videTheme || {}
var dark = theme.dark !== undefined ? theme.dark : !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches)
var fallback = dark
  ? { popover: '#1e1e1e', bg: '#111111', border: '#333333', accent: 'rgb(219,125,94)', fg: '#d9d9d9', fgMuted: '#aaaaaa', fgSubtle: '#878787' }
  : { popover: '#ffffff', bg: '#f1f1f1', border: '#d4d4d4', accent: 'rgb(201,100,66)', fg: '#1f1f1f', fgMuted: '#555555', fgSubtle: '#777777' }
function tone(key) { return theme[key] || fallback[key] }
var hover = dark ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.05)'

var CSS =
  '*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;line-height:1.45;' +
  'letter-spacing:normal;text-transform:none;font-style:normal;-webkit-font-smoothing:antialiased}' +
  ':host{all:initial;--bg:' + tone('popover') + ';--field:' + tone('bg') + ';--fg:' + tone('fg') + ';--muted:' + tone('fgMuted') + ';--subtle:' + tone('fgSubtle') +
  ';--line:' + tone('border') + ';--accent:' + tone('accent') + ';--agent:' + tone('accent') + ';--pin:' + tone('accent') + ';--done:' + tone('fgSubtle') +
  ';--hover:' + hover + ';color:var(--fg)}' +
  '.layer{position:absolute;left:0;top:0;width:0;height:0}' +
  '.pin{position:absolute;width:24px;height:24px;margin:-24px 0 0 -12px;border-radius:12px 12px 12px 0;background:var(--pin);color:#fff;' +
  'font-weight:600;font-size:11px;display:flex;align-items:center;justify-content:center;cursor:pointer;border:2px solid var(--bg);box-shadow:0 2px 6px rgba(0,0,0,.45);transform:rotate(-45deg)}' +
  '.pin span{transform:rotate(45deg);font-size:11px;font-weight:600}.pin.done{background:var(--done)}.pin.sel{outline:2px solid var(--fg);outline-offset:1px}' +
  '.card{position:fixed;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:4px;box-shadow:0 25px 50px -12px rgba(0,0,0,.5);z-index:2}' +
  // Hangs from the toolbar's Comments button, the last one at its right end
  // (8px toolbar padding + half a 24px button = 20px from the edge).
  '.panel{right:8px;top:4px;width:300px;max-height:70vh;display:flex;flex-direction:column}' +
  '.panel::before,.panel::after{content:"";position:absolute;right:14px;width:0;height:0;border:6px solid transparent;border-top:0}' +
  '.panel::before{top:-7px;border-bottom:7px solid var(--line)}.panel::after{top:-6px;border-bottom:7px solid var(--bg)}' +
  '.head{display:flex;align-items:center;gap:8px;padding:6px 6px 6px 10px;border-bottom:1px solid var(--line);font-weight:600}' +
  '.grow{flex:1}.list{overflow:auto;padding:4px}' +
  '.row{padding:6px 8px;cursor:pointer;display:flex;gap:8px;border-radius:2px;color:var(--muted)}.row:hover{background:var(--hover);color:var(--fg)}' +
  '.row .n{font-weight:600;color:var(--pin)}.row.done .n,.row.done .t{color:var(--done)}.row .t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}' +
  '.row .c{color:var(--subtle)}.empty,.hint{padding:8px 10px;color:var(--subtle)}' +
  '.pop{width:300px;display:flex;flex-direction:column;gap:8px;padding:10px}' +
  '.msg{display:flex;flex-direction:column;gap:2px}.who{font-size:11px;color:var(--subtle);display:flex;gap:6px;align-items:center}' +
  '.body{white-space:pre-wrap;word-break:break-word}.quote{border-left:2px solid var(--line);padding-left:6px;color:var(--muted)}' +
  '.badge{background:var(--agent);color:#fff;border-radius:999px;padding:0 6px;font-size:10px;font-weight:600}' +
  'textarea{width:100%;min-height:56px;resize:vertical;color:var(--fg);background:var(--field);border:1px solid var(--line);border-radius:4px;padding:6px 8px;outline:none}' +
  'textarea:focus{border-color:var(--accent)}' +
  '.btns{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}' +
  'button{color:var(--muted);background:var(--field);border:1px solid var(--line);border-radius:999px;height:24px;padding:0 10px;cursor:pointer;font-weight:500}' +
  'button:hover{background:var(--hover);color:var(--fg)}button.go{background:var(--accent);border-color:transparent;color:#fff}button.go:hover{filter:brightness(1.1);color:#fff}' +
  'button.x{border:0;background:transparent;width:24px;padding:0;font-size:15px;border-radius:2px}' +
  'button.toggle[aria-pressed="true"]{color:var(--accent);border-color:var(--accent)}' +
  '.err{color:#e5534b;display:flex;flex-direction:column;gap:4px}.bubble{position:fixed;z-index:3;background:var(--accent);color:#fff;border-color:transparent;box-shadow:0 4px 12px rgba(0,0,0,.4)}'

function h(tag, props, children) {
  var el = document.createElement(tag)
  props = props || {}
  Object.keys(props).forEach(function (k) {
    if (k === 'class') el.className = props[k]
    else if (k === 'text') el.textContent = props[k]
    else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), props[k])
    else el.setAttribute(k, props[k])
  })
  ;(children || []).forEach(function (c) { if (c) el.appendChild(c) })
  return el
}

function hashOn() {
  return location.hash.indexOf(MODE) !== -1
}

function docSize() {
  var d = document.documentElement
  return { w: Math.max(d.scrollWidth, d.clientWidth, 1), h: Math.max(d.scrollHeight, d.clientHeight, 1) }
}

// A short CSS path to an element: #id, or tag:nth-of-type steps up to 4 deep.
function selectorOf(el) {
  var parts = []
  while (el && el.nodeType === 1 && el !== document.documentElement && el !== document.body && parts.length < 4) {
    if (el.id && /^[A-Za-z][\w-]*$/.test(el.id)) { parts.unshift('#' + el.id); break }
    var tag = el.tagName.toLowerCase()
    var n = 1
    for (var s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === el.tagName) n++
    parts.unshift(tag + ':nth-of-type(' + n + ')')
    el = el.parentElement
  }
  return parts.join(' > ')
}

function insideHost(e) {
  var path = e.composedPath ? e.composedPath() : []
  return path.indexOf(host) !== -1
}

function mine() {
  var frame = vide.canvas.frame || null
  return comments.filter(function (c) { return (c.frame || null) === frame })
}

function rootsOf(list) {
  return list.filter(function (c) { return !c.parent })
}

function repliesOf(rootId) {
  return mine().filter(function (c) { return c.parent === rootId })
}

function number(rootComment) {
  return rootsOf(mine()).indexOf(rootComment) + 1
}

// ---- data

function load() {
  if (unsupported) return Promise.resolve()
  return vide.api('comments?version=' + encodeURIComponent(vide.canvas.version || '')).then(function (res) {
    var json = JSON.stringify(res.comments)
    if (json === lastJson) return
    lastJson = json
    comments = res.comments
    render()
  }).catch(function () { /* offline or canvas gone: keep what is shown */ })
}

function send(method, path, body) {
  return vide.api('comments' + (path ? '/' + path : ''), { method: method, body: body })
}

// ---- drawing

function ensureHost() {
  if (host) return
  host = document.createElement('vide-comments')
  host.style.cssText = 'all:initial;position:absolute;left:0;top:0;width:0;height:0;z-index:2147483647'
  root = host.attachShadow({ mode: 'open' })
  root.appendChild(h('style', { text: CSS }))
  layer = h('div', { class: 'layer' })
  root.appendChild(layer)
  document.documentElement.appendChild(host)
}

function pinPosition(c) {
  var size = docSize()
  return { x: c.anchor.x * size.w, y: c.anchor.y * size.h }
}

function render() {
  if (!on) return
  ensureHost()
  // Keep what is being typed while a poll redraws.
  var typed = pop && pop.querySelector('textarea') ? pop.querySelector('textarea').value : null
  var hadFocus = pop && root.activeElement && root.activeElement.tagName === 'TEXTAREA'
  layer.textContent = ''
  if (panel) panel.remove()
  if (pop) pop.remove()
  pop = null
  rootsOf(mine()).forEach(function (c) {
    if (c.resolved && !showResolved && c.id !== openThreadId) return
    var p = pinPosition(c)
    var pin = h('div', { class: 'pin' + (c.resolved ? ' done' : '') + (c.id === openThreadId ? ' sel' : ''), title: c.body.slice(0, 80),
      onclick: function (e) { e.stopPropagation(); openThread(c.id) } }, [h('span', { text: String(number(c)) })])
    pin.style.left = p.x + 'px'
    pin.style.top = p.y + 'px'
    layer.appendChild(pin)
  })
  if (compose) {
    var tmp = h('div', { class: 'pin sel' }, [h('span', { text: '+' })])
    tmp.style.left = compose.x + 'px'
    tmp.style.top = compose.y + 'px'
    layer.appendChild(tmp)
  }
  panel = buildPanel()
  root.appendChild(panel)
  if (compose) showCompose(typed)
  else if (openThreadId) showThread(typed, hadFocus)
}

function buildPanel() {
  var roots = rootsOf(mine())
  var shown = roots.filter(function (c) { return showResolved || !c.resolved })
  var list = h('div', { class: 'list' })
  if (unsupported) list.appendChild(h('div', { class: 'empty', text: 'Comments work on a page, or on a board or deck frame opened full size.' }))
  else if (!shown.length) list.appendChild(h('div', { class: 'empty', text: roots.length ? 'No open comments.' : 'No comments yet.' }))
  shown.forEach(function (c) {
    list.appendChild(h('div', { class: 'row' + (c.resolved ? ' done' : ''), onclick: function () { openThread(c.id, true) } }, [
      h('span', { class: 'n', text: String(number(c)) }),
      h('span', { class: 't', text: c.body }),
      h('span', { class: 'c', text: repliesOf(c.id).length ? String(repliesOf(c.id).length) : '' }),
    ]))
  })
  var box = h('button', { class: 'toggle', 'aria-pressed': String(showResolved), text: 'Resolved', title: 'Show resolved comments', onclick: function () { showResolved = !showResolved; render() } })
  return h('div', { class: 'card panel' }, [
    h('div', { class: 'head' }, [
      h('span', { class: 'grow', text: 'Comments' }),
      box,
      h('button', { class: 'x', title: 'Close comments', 'aria-label': 'Close comments', text: '×', onclick: function () { setMode(false) } }),
    ]),
    list,
    unsupported ? null : h('div', { class: 'hint', text: 'Click anywhere on the page to comment, or select text.' }),
  ])
}

// Places a popover near a document point, kept inside the viewport.
function place(card, docX, docY, width) {
  var x = Math.min(Math.max(8, docX - window.scrollX + 14), window.innerWidth - width - 8)
  var y = Math.min(Math.max(8, docY - window.scrollY), Math.max(8, window.innerHeight - 220))
  card.style.left = x + 'px'
  card.style.top = y + 'px'
}

function showCompose() {
  var area = h('textarea', { placeholder: 'Add a comment…', 'aria-label': 'Comment' })
  var err = h('div', { class: 'err' })
  function post() {
    if (!area.value.trim()) return
    var a = compose.anchor
    send('POST', '', { version: vide.canvas.version, frame: vide.canvas.frame || undefined, anchor: a, body: area.value }).then(function (res) {
      compose = null
      openThreadId = res.comment.id
      lastJson = ''
      return load()
    }).catch(function (e) { err.textContent = e.message })
  }
  area.addEventListener('keydown', function (e) {
    e.stopPropagation()
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) post()
    if (e.key === 'Escape') { compose = null; render() }
  })
  pop = h('div', { class: 'card pop' }, [
    compose.anchor.text ? h('div', { class: 'quote', text: compose.anchor.text }) : null,
    area, err,
    h('div', { class: 'btns' }, [
      h('button', { text: 'Cancel', onclick: function () { compose = null; render() } }),
      h('button', { class: 'go', text: 'Comment', onclick: post }),
    ]),
  ])
  place(pop, compose.x, compose.y, 300)
  root.appendChild(pop)
  area.focus()
}

function message(c) {
  var agent = c.author === 'agent'
  return h('div', { class: 'msg' }, [
    h('div', { class: 'who' }, [
      document.createTextNode(agent ? 'Agent' : 'You'),
      agent ? h('span', { class: 'badge', text: 'agent' }) : null,
      document.createTextNode(new Date(c.created).toLocaleString()),
    ]),
    h('div', { class: 'body', text: c.body }),
  ])
}

function copyText(c) {
  var where = c.anchor.text ? ' on "' + c.anchor.text + '"' : c.anchor.selector ? ' at ' + c.anchor.selector : ''
  return 'Comment on canvas ' + vide.canvas.id + ' (v' + c.version + ')' + where + ': ' + c.body
}

function showThread(typed, refocus) {
  var c = rootsOf(mine()).filter(function (x) { return x.id === openThreadId })[0]
  if (!c) { openThreadId = null; return }
  var area = h('textarea', { placeholder: 'Reply…', 'aria-label': 'Reply' })
  if (typed) area.value = typed
  var err = h('div', { class: 'err' })
  function fail(e) { err.textContent = e.message }
  function after() { lastJson = ''; return load() }
  function reply() {
    if (!area.value.trim()) return
    send('POST', '', { parent: c.id, body: area.value }).then(after).catch(fail)
  }
  area.addEventListener('keydown', function (e) {
    e.stopPropagation()
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) reply()
  })
  var sendBtn = h('button', { text: c.sentToAgent ? 'Sent to agent ✓' : 'Send to agent', title: 'Type this comment into the session that made the canvas', onclick: function () {
    send('POST', c.id + '/send').then(after).catch(function (e) {
      err.textContent = ''
      err.appendChild(h('div', { text: e.message }))
      err.appendChild(h('button', { text: 'Copy comment', onclick: function () {
        try { navigator.clipboard.writeText(copyText(c)) } catch (x) { /* no clipboard */ }
      } }))
    })
  } })
  pop = h('div', { class: 'card pop' }, [
    c.anchor.text ? h('div', { class: 'quote', text: c.anchor.text }) : null,
    message(c),
    h('div', {}, repliesOf(c.id).map(message)),
    area, err,
    h('div', { class: 'btns' }, [
      h('button', { text: c.resolved ? 'Reopen' : 'Resolve', onclick: function () {
        send('PATCH', c.id, { resolved: !c.resolved }).then(after).catch(fail)
      } }),
      sendBtn,
      h('button', { text: 'Delete', onclick: function () {
        send('DELETE', c.id).then(function () { openThreadId = null; return after() }).catch(fail)
      } }),
      h('button', { text: 'Close', onclick: function () { openThreadId = null; render() } }),
      h('button', { class: 'go', text: 'Reply', onclick: reply }),
    ]),
  ])
  var p = pinPosition(c)
  place(pop, p.x, p.y, 300)
  root.appendChild(pop)
  if (refocus) { area.focus(); area.setSelectionRange(area.value.length, area.value.length) }
}

function openThread(id, scroll) {
  compose = null
  openThreadId = id
  if (scroll) {
    var c = comments.filter(function (x) { return x.id === id })[0]
    if (c) {
      var p = pinPosition(c)
      window.scrollTo({ left: Math.max(0, p.x - window.innerWidth / 2), top: Math.max(0, p.y - window.innerHeight / 2), behavior: 'smooth' })
    }
  }
  render()
}

// ---- gestures

function startCompose(docX, docY, target, text) {
  var size = docSize()
  openThreadId = null
  var anchor = { x: Math.min(1, Math.max(0, docX / size.w)), y: Math.min(1, Math.max(0, docY / size.h)) }
  var sel = target && target.nodeType === 1 ? selectorOf(target) : ''
  if (sel) anchor.selector = sel
  if (text) anchor.text = text.slice(0, 300)
  compose = { x: docX, y: docY, anchor: anchor }
  removeBubble()
  render()
}

function removeBubble() {
  if (bubble) bubble.remove()
  bubble = null
}

function onClick(e) {
  if (!on || unsupported || insideHost(e)) return
  e.preventDefault()
  e.stopPropagation()
  var sel = window.getSelection()
  if (sel && !sel.isCollapsed && String(sel)) return // the Comment bubble handles selections
  if (compose || openThreadId) {
    // A click away from an open box just closes it.
    compose = null
    openThreadId = null
    render()
    return
  }
  startCompose(e.pageX, e.pageY, document.elementFromPoint(e.clientX, e.clientY), '')
}

function onMouseUp(e) {
  if (!on || unsupported || insideHost(e)) return
  setTimeout(function () {
    removeBubble()
    var sel = window.getSelection()
    var text = sel ? String(sel).trim() : ''
    if (!text || !sel.rangeCount) return
    var range = sel.getRangeAt(0)
    var rect = range.getBoundingClientRect()
    ensureHost()
    bubble = h('button', { class: 'bubble', text: 'Comment', onmousedown: function (ev) { ev.preventDefault() }, onclick: function () {
      var node = range.commonAncestorContainer
      var el = node.nodeType === 1 ? node : node.parentElement
      startCompose(rect.left + rect.width / 2 + window.scrollX, rect.top + window.scrollY, el, text)
      sel.removeAllRanges()
    } })
    bubble.style.left = Math.max(8, Math.min(window.innerWidth - 90, rect.left + rect.width / 2 - 36)) + 'px'
    bubble.style.top = Math.max(8, rect.top - 34) + 'px'
    root.appendChild(bubble)
  }, 0)
}

function onResize() {
  if (on) render()
}

// ---- mode

function setMode(next) {
  if (next === on) return
  on = next
  if (on) {
    ensureHost()
    document.addEventListener('click', onClick, true)
    document.addEventListener('mouseup', onMouseUp, true)
    window.addEventListener('resize', onResize)
    oldCursor = document.documentElement.style.cursor
    document.documentElement.style.cursor = 'crosshair'
    // A board/deck viewer has no single page to pin on.
    vide.manifest().then(function (m) {
      unsupported = m.kind !== 'page' && !vide.canvas.frame
      if (unsupported) render()
    }).catch(function () { /* treat as a page */ })
    lastJson = ''
    render()
    load()
    pollTimer = setInterval(function () {
      if (document.visibilityState === 'visible') load()
    }, POLL_MS)
  } else {
    document.removeEventListener('click', onClick, true)
    document.removeEventListener('mouseup', onMouseUp, true)
    window.removeEventListener('resize', onResize)
    document.documentElement.style.cursor = oldCursor
    clearInterval(pollTimer)
    compose = null
    openThreadId = null
    removeBubble()
    if (host) host.remove()
    host = root = layer = panel = pop = null
    // Take the hash off too, so the toolbar and the page agree.
    if (hashOn()) location.hash = ''
  }
}

window.addEventListener('hashchange', function () { setMode(hashOn()) })
window.addEventListener('load', function () { if (on) render() })

window.__videComments = {
  // toggle() flips comment mode; toggle(true|false) sets it.
  toggle: function (force) {
    var next = typeof force === 'boolean' ? force : !on
    if (next && !hashOn()) location.hash = MODE // hashchange turns it on
    else if (!next && hashOn()) location.hash = '' // hashchange turns it off
    else setMode(next)
    return next
  },
  isOn: function () { return on },
}

if (hashOn()) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setMode(true) })
  else setMode(true)
}
