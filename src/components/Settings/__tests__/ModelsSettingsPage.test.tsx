/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { ModelsSettingsPage } from '../ModelsSettingsPage'
import { useModelSettingsStore } from '@/stores/modelSettingsStore'
import { useInlineEditSettingsStore } from '@/stores/inlineEditSettingsStore'
import { useCommitMessageSettingsStore } from '@/stores/commitMessageSettingsStore'
import { useCodexModelsStore } from '@/stores/codexModelsStore'

beforeEach(() => {
  ;(global as any).window.api = { codexModels: vi.fn().mockResolvedValue([{ id: 'gpt-x', label: 'GPT-X' }]) }
  useModelSettingsStore.setState({ enabled: { claude: true, codex: false, bridge: false } })
})

afterEach(() => {
  cleanup()
  useCodexModelsStore.setState({ models: [] })
  useInlineEditSettingsStore.setState({ enabled: true, model: 'claude-sonnet-5' })
  useCommitMessageSettingsStore.setState({ enabled: false, model: 'claude-sonnet-5', prompt: '', rules: 'none' })
})

describe('ModelsSettingsPage inline edit section', () => {
  it('reflects the current enabled state', () => {
    useInlineEditSettingsStore.setState({ enabled: false })
    render(<ModelsSettingsPage />)
    expect(screen.getByRole('switch', { name: 'Inline Edit (Cmd+K)' })).toHaveAttribute('aria-checked', 'false')
  })

  it('toggles inline edit on click', () => {
    render(<ModelsSettingsPage />)
    fireEvent.click(screen.getByRole('switch', { name: 'Inline Edit (Cmd+K)' }))
    expect(useInlineEditSettingsStore.getState().enabled).toBe(false)
  })

  it('reflects the current model selection', () => {
    useInlineEditSettingsStore.setState({ model: 'claude-opus-5' })
    render(<ModelsSettingsPage />)
    expect(screen.getByLabelText('Inline Edit Model')).toHaveTextContent('Opus 5')
  })

  it('updates the model when changed', () => {
    render(<ModelsSettingsPage />)
    fireEvent.click(screen.getByLabelText('Inline Edit Model'))
    fireEvent.click(screen.getByRole('option', { name: 'Haiku 4.5' }))
    expect(useInlineEditSettingsStore.getState().model).toBe('claude-haiku-4-5-20251001')
  })
})

describe('ModelsSettingsPage commit messages section', () => {
  it('reflects the current enabled state', () => {
    useCommitMessageSettingsStore.setState({ enabled: true })
    render(<ModelsSettingsPage />)
    expect(screen.getByRole('switch', { name: 'Commit Messages' })).toHaveAttribute('aria-checked', 'true')
  })

  it('toggles on click', () => {
    render(<ModelsSettingsPage />)
    fireEvent.click(screen.getByRole('switch', { name: 'Commit Messages' }))
    expect(useCommitMessageSettingsStore.getState().enabled).toBe(true)
  })

  it('reflects the current model selection', () => {
    useCommitMessageSettingsStore.setState({ model: 'claude-opus-5' })
    render(<ModelsSettingsPage />)
    expect(screen.getByLabelText('Commit Message Model')).toHaveTextContent('Opus 5')
  })

  it('updates the prompt when changed, leaving empty as the default sentinel', () => {
    render(<ModelsSettingsPage />)
    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'Always mention the ticket number' } })
    expect(useCommitMessageSettingsStore.getState().prompt).toBe('Always mention the ticket number')
  })
})

describe('ModelsSettingsPage model types and rules', () => {
  const pick = (select: string, option: string) => {
    fireEvent.click(screen.getByLabelText(select))
    fireEvent.click(screen.getByRole('option', { name: option }))
  }

  it('offers only the types that are on', () => {
    render(<ModelsSettingsPage />)
    fireEvent.click(screen.getByLabelText('Commit Message Model Type'))
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Claude'])
  })

  it('switches a feature to Codex, then to one of its models', async () => {
    useModelSettingsStore.setState({ enabled: { claude: true, codex: true, bridge: false } })
    useCommitMessageSettingsStore.setState({ enabled: true })
    render(<ModelsSettingsPage />)
    pick('Commit Message Model Type', 'Codex')
    expect(useCommitMessageSettingsStore.getState().model).toBe('codex:')
    await vi.waitFor(() => expect(useCodexModelsStore.getState().models).toHaveLength(1))
    pick('Commit Message Model', 'GPT-X')
    expect(useCommitMessageSettingsStore.getState().model).toBe('codex:gpt-x')
    expect(useInlineEditSettingsStore.getState().model).toBe('claude-sonnet-5')
  })

  it('still shows the picked model after its type was turned off', () => {
    useInlineEditSettingsStore.setState({ model: 'codex:gpt-old' })
    render(<ModelsSettingsPage />)
    expect(screen.getByLabelText('Inline Edit Model')).toHaveTextContent('gpt-old')
  })

  it('sets the rules', () => {
    useCommitMessageSettingsStore.setState({ enabled: true })
    render(<ModelsSettingsPage />)
    pick('Commit Message Rules', 'Rocky')
    expect(useCommitMessageSettingsStore.getState().rules).toBe('rocky')
  })
})
