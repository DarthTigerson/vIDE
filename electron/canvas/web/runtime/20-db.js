// vIDE Canvas page runtime: the page database. vide.db.collection('todos')
// .add({...}); data is kept on this machine, per canvas, and is shared with
// the agent (canvas_data). Rows are { id, data, created, updated }.
var vide = window.vide

function colPath(name, rest) {
  return 'db/' + encodeURIComponent(name) + (rest ? '/' + encodeURIComponent(rest) : '')
}

function Collection(name) {
  this.name = name
}
Collection.prototype.get = function (id) {
  return vide.api(colPath(this.name, id)).catch(function (err) {
    if (/No such document/.test(err.message)) return null
    throw err
  })
}
// { limit, offset } -> { rows, total }, newest first.
Collection.prototype.list = function (opts) {
  opts = opts || {}
  var q = []
  if (opts.limit != null) q.push('limit=' + encodeURIComponent(opts.limit))
  if (opts.offset != null) q.push('offset=' + encodeURIComponent(opts.offset))
  return vide.api(colPath(this.name) + (q.length ? '?' + q.join('&') : ''))
}
// { equals: {field: value}, where: [{field, op, value}], orderBy, limit, offset }
// op is one of == != < <= > >= contains.
Collection.prototype.query = function (opts) {
  return vide.api(colPath(this.name) + '/query', { method: 'POST', body: opts || {} })
}
Collection.prototype.set = function (id, data) {
  return vide.api(colPath(this.name, id), { method: 'PUT', body: data })
}
Collection.prototype.add = function (data) {
  return vide.api(colPath(this.name), { method: 'POST', body: data })
}
Collection.prototype.update = function (id, patch) {
  return vide.api(colPath(this.name, id), { method: 'PATCH', body: patch })
}
Collection.prototype.delete = function (id) {
  return vide.api(colPath(this.name, id), { method: 'DELETE' })
}

var db = (vide.db = {})
db.collection = function (name) {
  return new Collection(name)
}
// writes: [{ op: 'set'|'update'|'delete', collection, id?, data? }], saved together.
db.batch = function (writes) {
  return vide.api('db/_batch', { method: 'POST', body: { writes: writes } })
}

// Calls cb(collectionName) when a collection changes (from this page, another
// tab or the agent). Polls every 2 s while the page is visible. Returns an
// unsubscribe function.
var listeners = []
var revisions = null
var timer = null

function poll() {
  if (document.hidden || !listeners.length) return
  vide.api('db/_rev').then(
    function (res) {
      var next = res.revisions || {}
      var prior = revisions
      revisions = next
      if (!prior) return
      var names = Object.keys(next).concat(Object.keys(prior))
      var changed = names.filter(function (n, i) {
        return names.indexOf(n) === i && next[n] !== prior[n]
      })
      changed.forEach(function (name) {
        listeners.slice().forEach(function (l) {
          if (l.collection === name || l.collection === '*') {
            try {
              l.cb(name)
            } catch (e) {
              console.error(e)
            }
          }
        })
      })
    },
    function () {}
  )
}

db.onChange = function (collection, cb) {
  var entry = { collection: collection, cb: cb }
  listeners.push(entry)
  if (!timer) {
    poll()
    timer = setInterval(poll, 2000)
  }
  return function () {
    listeners = listeners.filter(function (l) {
      return l !== entry
    })
    if (!listeners.length && timer) {
      clearInterval(timer)
      timer = null
      revisions = null
    }
  }
}
