import { describe, it, expect } from 'vitest'
import { SHARE_ACTION } from '../canvasShareActions'
import { usePeekEventStore } from '@/stores/peekEventStore'

describe('SHARE_ACTION', () => {
  it('is switched off for now and says sharing is coming soon', () => {
    void SHARE_ACTION.run({ canvasId: 'abcdefghij12', browserId: 'b' } as never)
    expect(usePeekEventStore.getState().events.map((e) => e.text)).toEqual(['Sharing canvases is coming soon'])
    expect(SHARE_ACTION.label).toBe('Share (coming soon)')
  })
})
