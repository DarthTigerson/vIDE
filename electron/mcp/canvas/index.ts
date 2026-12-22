import type { CanvasFeature } from './context'
import { boards } from './boards'
import { versions } from './versions'
import { decks } from './decks'
import { templates } from './templates'
import { data } from './data'
import { files } from './files'
import { comments } from './comments'
import { sharing } from './sharing'
import { asks } from './asks'

// Every vIDE Canvas feature's tools and instructions, after the core tools in
// canvasTools.ts. One module per feature so they can grow independently.
export const CANVAS_FEATURES: CanvasFeature[] = [boards, versions, decks, templates, data, files, comments, sharing, asks]
