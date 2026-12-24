// vIDE Canvas page runtime, core. Served (with every other file in this
// folder, in name order) as /_vide/runtime.js into each canvas page; see
// electron/canvas/protocol.ts. Plain browser JS, no build step: these files
// ship verbatim. window.__videCanvas = { id, version, frame } is set first.
var ctx = window.__videCanvas || {}
var vide = (window.vide = window.vide || {})
vide.canvas = { id: ctx.id, version: ctx.version, frame: ctx.frame }

// Same-origin call to a vIDE route: vide.api('db/todos', { method: 'POST', body: {...} }).
// Resolves to the parsed JSON, or rejects with the route's error message.
vide.api = function (path, options) {
  options = options || {}
  var init = { method: options.method || 'GET', headers: {} }
  if (options.body !== undefined) {
    if (options.body instanceof Blob || options.body instanceof ArrayBuffer) {
      init.body = options.body
    } else {
      init.body = JSON.stringify(options.body)
      init.headers['Content-Type'] = 'application/json'
    }
  }
  return fetch('/_api/' + path, init).then(function (res) {
    var type = res.headers.get('Content-Type') || ''
    var parsed = type.indexOf('application/json') === 0 ? res.json() : res.text()
    return parsed.then(function (value) {
      if (!res.ok) throw new Error((value && value.error) || 'vIDE answered ' + res.status)
      return value
    })
  })
}

// The version's manifest: { id, title, version, kind, frames, versions }.
vide.manifest = function () {
  return vide.api('manifest' + (ctx.version ? '?v=' + ctx.version : ''))
}
