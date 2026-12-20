// What Inline Edit and commit messages can be written by. A plain string is a
// Claude model, run by the Claude CLI.
export type TextModel = string | CodexTextModel | ServerTextModel

// `codex` is the model's name, or empty for the one Codex uses by default.
export interface CodexTextModel {
  codex: string
}

// Anything that speaks the OpenAI chat API: Bridge, or a llama.cpp server.
export interface ServerTextModel {
  endpoint: string
  apiKey: string
  modelId: string
  // Shown in error messages.
  name: string
  reasoningEffort?: string
}

export interface CodexModelInfo {
  id: string
  label: string
}
