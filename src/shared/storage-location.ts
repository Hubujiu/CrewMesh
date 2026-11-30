export interface StorageLocation { path: string; home?: string; previousPath?: string; lastMigrationError?: string }
export interface StorageMigrationPreview { token: string; source: string; destination: string; bytes: number; fileCount: number }
