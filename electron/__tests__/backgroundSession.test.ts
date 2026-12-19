import { describe, it, expect } from 'vitest'
import { refusedBackgroundSession } from '../backgroundSession'

describe('refusedBackgroundSession', () => {
  it('reads the id from what claude --continue really prints', () => {
    const output =
      '\x1b7\x1b[r\x1b8\x1b[?25h\x1b[95mYour\x1b[6Gmost\x1b[11Grecent\x1b[18Gconversation\x1b[31Gis\x1b[34Grunning\x1b[42Gin\x1b[45Gthe\x1b[49Gbackground\x1b[39m\r\r\n' +
      '\x1b[95m(session\x1b[10Gfa82a462-e83b-4903-af64-fddc41ec42d9).\x1b[49GUse\x1b[53G`claude\x1b[39m\r\r\n'
    expect(refusedBackgroundSession(output)).toBe('fa82a462')
  })

  it('reads an id split over two lines in a narrow panel', () => {
    expect(refusedBackgroundSession(
      'is running in the\r\r\n\x1b[95mbackground\r\r\n(session\r\r\nfa82a\x1b[39m\r\r\n\x1b[95m462-e83b-4903-af64-fddc41ec42d9).'
    )).toBe('fa82a462')
  })

  it('reads the short id claude --resume prints', () => {
    expect(refusedBackgroundSession(
      'That session is running in the background (fa82a462). Run `claude attach fa82a462` to open it'
    )).toBe('fa82a462')
  })

  it('ignores other output', () => {
    expect(refusedBackgroundSession('No conversation found to continue')).toBeNull()
    expect(refusedBackgroundSession('is running in the background (session $(rm -rf))')).toBeNull()
  })
})
