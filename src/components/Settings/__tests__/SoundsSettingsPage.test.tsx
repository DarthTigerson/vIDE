/// <reference types="@testing-library/jest-dom" />
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { SoundsSettingsPage } from '../SoundsSettingsPage'
import { useSoundSettingsStore } from '@/stores/soundSettingsStore'

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn() }))
vi.mock('@/lib/sounds', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/sounds')>()), playSound }))

beforeEach(() => {
  playSound.mockClear()
  useSoundSettingsStore.setState({
    enabled: { done: true, approval: true, notification: false }, soundId: { done: 'wood', approval: 'wood', notification: 'wood' }, muted: false, volume: 60,
  })
  render(<SoundsSettingsPage />)
})
afterEach(cleanup)

describe('SoundsSettingsPage', () => {
  it('switches each sound on its own, greying out the one that is off', () => {
    expect(screen.getByLabelText('Agent finishes: sound')).toBeEnabled()
    expect(screen.getByLabelText('Notifications: sound')).toBeDisabled()
    fireEvent.click(screen.getByRole('switch', { name: 'Notifications' }))
    expect(screen.getByLabelText('Notifications: sound')).toBeEnabled()
    expect(useSoundSettingsStore.getState().enabled).toEqual({ done: true, approval: true, notification: true })
  })

  it('offers all six sounds, and plays the one picked', () => {
    fireEvent.click(screen.getByLabelText('Agent finishes: sound'))
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Wood', 'Glass', 'Felt', 'Hex', 'Drop', 'Eridian'])
    fireEvent.click(screen.getByRole('option', { name: 'Hex' }))
    expect(useSoundSettingsStore.getState().soundId).toEqual({ done: 'hex', approval: 'wood', notification: 'wood' })
    expect(playSound).toHaveBeenCalledExactlyOnceWith('hex', 'done', 60)
  })

  it('has a sound of its own for approvals', () => {
    fireEvent.click(screen.getByRole('button', { name: 'Agent needs approval: test sound' }))
    expect(playSound).toHaveBeenCalledExactlyOnceWith('wood', 'approval', 60)
  })

  it('plays at the new volume once the slider is let go', () => {
    const slider = screen.getByLabelText('Volume')
    fireEvent.change(slider, { target: { value: '25' } })
    expect(playSound).not.toHaveBeenCalled()
    fireEvent.pointerUp(slider)
    expect(playSound).toHaveBeenCalledExactlyOnceWith('wood', 'done', 25)
  })

  it('says so when muted', () => {
    expect(screen.queryByRole('button', { name: 'Unmute' })).toBeNull()
    cleanup()
    useSoundSettingsStore.setState({ muted: true })
    render(<SoundsSettingsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }))
    expect(useSoundSettingsStore.getState().muted).toBe(false)
  })
})
