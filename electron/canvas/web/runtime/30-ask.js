// vIDE Canvas page runtime: ask Claude. vide.ask(prompt, {system}) -> Promise
// of the answer text. vIDE asks the user once per canvas, and each question
// uses their Claude account, so keep prompts small. window.claude.complete is
// the same call under the name claude.ai artifacts use.
var vide = window.vide

vide.ask = function (prompt, options) {
  var body = { prompt: String(prompt) }
  if (options && options.system) body.system = String(options.system)
  return vide.api('ask', { method: 'POST', body: body }).then(function (res) {
    return res.answer
  })
}

window.claude = window.claude || {
  complete: function (prompt) {
    return vide.ask(prompt)
  },
}
