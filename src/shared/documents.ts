import type { TaskAttachmentDraft, TaskInput } from './project.js'

export type DocumentFormat = 'markdown' | 'text' | 'csv' | 'folder'
export const documentLimit = 128_000
export const documentImportFileLimit = 200
export const documentImportTotalLimit = 500_000
export const documentImportDepthLimit = 16
export const documentCollectionNameLimit = 64

export interface DocumentCollection { id: string; spaceId: string; name: string; createdAt: number; updatedAt: number; canEdit: boolean }

export interface DocumentSummary {
  collectionId?: string
  id: string
  spaceId?: string
  parentId?: string
  title: string
  format: DocumentFormat
  updatedAt: number
  updatedByName?: string
  revision: number
  taskIds: string[]
  createdTaskIds?: string[]
  canEdit: boolean
}

export interface CsvPresentation { version: 1; cells: Record<string, { bold?: boolean; align?: 'left' | 'center' | 'right' }> }

export interface DocumentVersion {
  revision: number
  title: string
  content: string
  createdAt: number
  authorName?: string
  csvPresentation?: CsvPresentation
}

export interface OpenDocument extends DocumentSummary {
  content: string
  csvPresentation?: CsvPresentation
  history: Omit<DocumentVersion, 'content'>[]
}

export interface DocumentTreeStamp { id: string; revision: number; updatedAt: number; parentId?: string; spaceId?: string; collectionId?: string }
export interface DocumentSearchResult { items: { id: string; title: string; spaceId?: string; collectionId?: string; excerpt: string }[]; truncated: boolean }

export type DocumentCommand =
  | { type: 'document.collectionCreate'; spaceId: string; name: string }
  | { type: 'document.collectionRename'; id: string; name: string }
  | { type: 'document.collectionDelete'; id: string }
  | { type: 'document.create'; spaceId?: string; parentId?: string; collectionId?: string; title: string; format: DocumentFormat; content: string }
  | { type: 'document.importTree'; spaceId?: string; parentId?: string; collectionId?: string; files: { path: string; content: string }[] }
  | { type: 'document.open'; id: string }
  | { type: 'document.version'; id: string; revision: number }
  | { type: 'document.save'; id: string; revision: number; title: string; content: string; csvPresentation?: CsvPresentation }
  | { type: 'document.restore'; id: string; revision: number; from: number }
  | { type: 'document.move'; id: string; parentId?: string }
  | { type: 'document.relocate'; id: string; expectedTree: DocumentTreeStamp[]; destination: { spaceId: string | null; collectionId: string | null; parentId: string | null } }
  | { type: 'document.search'; query: string; spaceId?: string }
  | { type: 'document.createTask'; id: string; title: string; description: string }
  | { type: 'document.createTask'; id: string; spaceId: string; input: TaskInput; requestId: string; attachmentDraft?: TaskAttachmentDraft }
  | { type: 'document.link'; id: string; taskId: string; linked: boolean }
  | { type: 'document.delete'; id: string }

export interface DocumentResult {
  documentSearch?: DocumentSearchResult
  document?: OpenDocument
  documentVersion?: DocumentVersion
}
