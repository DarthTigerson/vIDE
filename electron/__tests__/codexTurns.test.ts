import { expect, it } from 'vitest'
import { parseTurns } from '../codexTurns'

const line = (payload: object, type = 'event_msg') => JSON.stringify({ type, payload })

it('reads each turn with its outcome and the files it edited', () => {
  const turns = parseTurns([
    line({ type: 'task_started' }),
    line({ type: 'patch_apply_end', success: true, changes: { '/p/a.svg': {}, '/p/b.svg': {} } }),
    line({ type: 'patch_apply_end', success: false, changes: { '/p/no.svg': {} } }),
    line({ type: 'item_completed', item: { type: 'FileChange', status: 'completed', changes: [{ path: '/p/a.svg' }, { path: '/p/c.svg' }] } }),
    line({ type: 'task_complete', last_agent_message: 'Done', started_at: 5 }),
    line({ type: 'task_complete', last_agent_message: null, error: { message: 'model not supported' } }),
    line({ type: 'turn_aborted', reason: 'interrupted' }),
    'half a li',
  ].join('\n'))
  expect(turns).toEqual([
    { message: 'Done', error: '', interrupted: false, files: ['/p/a.svg', '/p/b.svg', '/p/c.svg'], startedAt: 5000 },
    { message: '', error: 'model not supported', interrupted: false, files: [], startedAt: 0 },
    { message: '', error: '', interrupted: true, files: [], startedAt: 0 },
  ])
})
