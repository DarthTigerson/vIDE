// vIDE Canvas page runtime: files. Uploads people add on the page are kept on
// this machine with the canvas (and the agent can read them: canvas_files);
// download() hands the viewer a file to save.
var vide = window.vide
var files = (vide.files = {})

function fileUrl(name) {
  return '/_api/files/' + encodeURIComponent(name)
}

// fileOrBlob: a File or Blob (a name is taken from a File). -> { name, url }.
// vIDE may rename the file when the name is taken.
files.upload = function (fileOrBlob, name) {
  var type = fileOrBlob.type || 'application/octet-stream'
  var wanted = name || fileOrBlob.name || 'file'
  return vide
    .api('files?name=' + encodeURIComponent(wanted) + '&type=' + encodeURIComponent(type), { method: 'POST', body: fileOrBlob })
    .then(function (info) {
      return { name: info.name, size: info.size, type: info.type, url: fileUrl(info.name) }
    })
}

// -> [{ name, size, type, uploaded, url }], newest first.
files.list = function () {
  return vide.api('files').then(function (res) {
    return res.files.map(function (f) {
      f.url = fileUrl(f.name)
      return f
    })
  })
}

files.url = fileUrl

files.remove = function (name) {
  return vide.api('files/' + encodeURIComponent(name), { method: 'DELETE' })
}

// Offers a file to save: a Blob, a string, or an object (saved as JSON).
files.download = function (content, filename, type) {
  var blob
  if (content instanceof Blob) {
    blob = content
  } else if (typeof content === 'string') {
    blob = new Blob([content], { type: type || 'text/plain' })
  } else {
    blob = new Blob([JSON.stringify(content, null, 2)], { type: type || 'application/json' })
  }
  var url = URL.createObjectURL(blob)
  var a = document.createElement('a')
  a.href = url
  a.download = filename || 'download'
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  setTimeout(function () {
    a.remove()
    URL.revokeObjectURL(url)
  }, 1000)
}
