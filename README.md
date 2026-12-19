# vIDE

**The IDE built around Claude Code.** Run Claude, Codex and local models side
by side, and review every change in a real editor. Free and open source.

![License](https://img.shields.io/badge/license-MIT-edc45b?style=flat-square&labelColor=211c12)
![GitHub release](https://img.shields.io/github/v/release/DarthTigerson/vIDE?style=flat-square&labelColor=211c12&color=edc45b)

![vIDE with a TypeScript file open, an Inline Edit waiting for review, Claude Code on the right, and a Codex sub-agent working under it](docs/screenshots/hero.png)

## Install

macOS (Apple Silicon) or Linux (x86_64, Debian/Ubuntu-based):

```bash
curl -fsSL https://raw.githubusercontent.com/DarthTigerson/vIDE/main/install.sh | bash
```

You also need the [Claude Code CLI](https://docs.claude.com/en/docs/claude-code),
or a local model. Other ways to install are [further down](#other-ways-to-install).

## Run your agents side by side

Claude Code and Codex run in vIDE as their real command-line apps, in real
terminals, with as many sessions as you like. Your conversations come back
after a restart.

Claude can also hand a job to Codex, or run a command in a terminal you can
see. Each one gets its own row under the Claude session. Click it to watch or
type along. Claude picks up the result when it is done.

![A gift card drawn by a Codex sub-agent, open in the editor next to the Claude session that asked for it](docs/screenshots/sub-agents.png)

## Change code without leaving the line

Select some code and say what you want. Inline Edit shows the change in the
file itself, and nothing is written until you accept it, one change at a time
or all at once. You can also send a selection to your agent, or ask it to
explain the code.

![Left: asking for a change under the selected code. Right: the proposed change, with accept and reject buttons on each part](docs/screenshots/inline-edit.png)

## Git, built in

Stage, commit, push and pull, read diffs, and follow your branches in a graph.
It works with several repositories at once, so you can check what an agent did
before any of it is committed.

![The git panel and the commit graph](docs/screenshots/git.png)

## Local models too

vIDE installs [llama.cpp](https://github.com/ggml-org/llama.cpp) with one
click. Point it at a `.gguf` file and chat with the model in the same panel as
Claude. Bridge connects to anything that speaks the OpenAI API, such as Ollama
or LM Studio.

vIDE's own memory use is kept low on purpose, to leave more room for the model.

![A local Qwen model answering in the agent panel, running through llama.cpp](docs/screenshots/local-models.png)

## And the rest

- **To Do board**: a board your agents can read and update as they work
- **Browser**: a full browser tab that agents can click through and read, and
  you can send them a screenshot of the page
- **Notes and Scripts**: both open to your agents as well
- **Store**: add language servers for Cmd+click go-to-definition, plus apps
  such as Docker and web search, only if you want them
- **Local autocomplete**: optional code completion from a model on your machine
- **Rocky**: Claude or Codex with the voice of Rocky from *Project Hail Mary*,
  in short replies that save tokens
- **Mobile Display**: open vIDE or your usage on a phone on the same network
- **vIDE Sync**: keep settings, to dos and notes the same on all your machines,
  through your own private git repo
- **Usage and cost**: see your Claude limits and estimated spend
- **Graphify**: build and browse a map of your codebase
- **Action Palette**: every command in one searchable list (`⌘⇧P`)

![The To Do board](docs/screenshots/todo-board.png)

## Make it yours

Eight themes, each in dark and light, or build your own. Panel style, code
colours, font and background are all separate choices.

![The eight built-in themes](docs/screenshots/themes.png)

## Requirements

- macOS on Apple Silicon, or Linux on x86_64 (Debian/Ubuntu-based). Intel Macs
  and Windows aren't supported
- [Claude Code CLI](https://docs.claude.com/en/docs/claude-code), installed and
  signed in, to use Claude
- Optional: [Codex CLI](https://developers.openai.com/codex/cli), to use Codex.
  Turn it on in Settings > Codex
- Optional: a `.gguf` model file, to run a model with llama.cpp

## Other ways to install

The install command puts vIDE in `/Applications` on macOS, or in
`~/.local/share/vide` on Linux, with a `vide` command in `~/.local/bin`.

### Manual installation

Download the latest archive for your platform from the
[Releases page](https://github.com/DarthTigerson/vIDE/releases):

- **macOS**: download `vIDE-arm64.zip`, unzip it, and drag `vIDE.app` to
  Applications. If macOS reports the app as "damaged" (a Gatekeeper quirk
  for unsigned, browser-downloaded apps — the app isn't actually damaged),
  run:
  ```bash
  xattr -cr /Applications/vIDE.app
  ```
- **Linux**: download `vIDE-x64.tar.gz` and extract it wherever you like:
  ```bash
  mkdir -p ~/.local/share/vide
  tar -xzf vIDE-x64.tar.gz -C ~/.local/share/vide
  ~/.local/share/vide/vide
  ```

### Build from source

```bash
git clone https://github.com/DarthTigerson/vIDE.git
cd vIDE
```

- **macOS**: run `./start.sh` — it installs dependencies, rebuilds native
  modules, and downloads the Electron binary if `npm install`'s scripts got
  blocked, before launching the dev build.
- **Linux**:
  ```bash
  npm install
  npm run dev
  ```

To build your own archive:

```bash
npm run dist:mac    # produces vIDE-arm64.zip under release/
npm run dist:linux  # produces vIDE-x64.tar.gz under release/
```

## Contributing

Issues and pull requests are welcome. vIDE is young, so
expect some rough edges.

### Contributors

- [![Thomas Bonnici](https://images.weserv.nl/?url=avatars.githubusercontent.com/DarthTigerson&w=32&h=32)](https://github.com/DarthTigerson) **Thomas Bonnici** — [@DarthTigerson](https://github.com/DarthTigerson)
- [![Gabriele Grech](https://images.weserv.nl/?url=avatars.githubusercontent.com/GGre4&w=32&h=32)](https://github.com/GGre4) **Gabriele Grech** — [@GGre4](https://github.com/GGre4)
- [![Keith Fenech](https://images.weserv.nl/?url=avatars.githubusercontent.com/taspanja&w=32&h=32)](https://github.com/taspanja) **Keith Fenech** — [@taspanja](https://github.com/taspanja)

## Not affiliated with Anthropic or OpenAI

vIDE is an independent project. It runs the Claude Code and Codex apps you
install yourself. "Claude" and "Codex" belong to their respective owners.

## License

[MIT](LICENSE)
