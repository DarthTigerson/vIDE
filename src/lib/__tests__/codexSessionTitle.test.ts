import { expect, it } from 'vitest'
import { codexSessionTitle } from '../claudeSessionName'

it('numbers Codex sessions unless the title says more than the folder name', () => {
  expect(codexSessionTitle('vIDE', '/Users/t/vIDE', 0)).toBe('Codex')
  expect(codexSessionTitle(undefined, '/Users/t/vIDE', 1)).toBe('Codex 2')
  expect(codexSessionTitle('Store banner', '/Users/t/vIDE', 0)).toBe('Store banner')
})
