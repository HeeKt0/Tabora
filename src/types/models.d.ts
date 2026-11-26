/**
 * Tabora Typed Data Models
 * "Your browser remembers."
 */

export interface TabSnapshot {
  id: string;
  chromeTabId: number | null;
  windowId: number | null;
  title: string;
  url: string;
  normalizedUrl: string;
  favicon: string;
  workspaceId: string | null;
  pinned: boolean;
  audible: boolean;
  active: boolean;
  capturedAt: string; // ISO 8601
  lastActiveAt: string; // ISO 8601
  closedAt: string | null; // ISO 8601 if closed
}

export interface SavedPage {
  id: string;
  title: string;
  url: string;
  normalizedUrl: string;
  favicon: string;
  description: string;
  workspaceId: string;
  collectionIds: string[];
  tags: string[]; // Tag names (lowercased/canonical)
  notes: string;
  savedAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
  lastAccessedAt: string | null; // ISO 8601
  accessCount: number;
  isArchived: boolean;
  sourceTabId: number | null;
}

export interface Workspace {
  id: string;
  name: string;
  icon: string; // Emoji or icon key
  color: string; // Hex color e.g. #0066FF
  description: string;
  isDefault: boolean;
  notes: string;
  sortOrder: number;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

export interface Collection {
  id: string;
  name: string;
  description: string;
  color: string;
  workspaceId: string | null;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

export interface Tag {
  id: string;
  name: string; // Canonical lowercase
  displayName: string;
  color: string;
  createdAt: string; // ISO 8601
}

export interface Note {
  id: string;
  title: string;
  content: string;
  workspaceId: string | null;
  pageId: string | null;
  tags: string[];
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

export interface ArchiveEntry {
  id: string;
  itemType: 'page' | 'tab';
  originalId: string;
  title: string;
  url: string;
  normalizedUrl: string;
  favicon: string;
  description: string;
  workspaceId: string | null;
  collectionIds: string[];
  tags: string[];
  notes: string;
  savedAt: string; // ISO 8601
  archivedAt: string; // ISO 8601
}

export interface UserPreferences {
  id: 'user_preferences';
  theme: 'system' | 'light' | 'dark' | 'midnight';
  accentColor: string;
  density: 'comfortable' | 'compact';
  defaultWorkspaceId: string;
  defaultSort: 'newest' | 'oldest' | 'title_asc' | 'last_accessed' | 'most_accessed';
  enableLocalSuggestions: boolean; // Opt-in local domain/keyword suggestions
  enableSemanticSearch: boolean; // Opt-in external AI endpoint (off by default)
  semanticEndpoint: string;
  semanticApiKey: string;
  confirmBeforeBulkClose: boolean;
  showDashboardOpenTabs: boolean;
  showDashboardRecentSaved: boolean;
  showDashboardRecentAccessed: boolean;
  showDashboardWorkspaces: boolean;
  showDashboardArchive: boolean;
  updatedAt: string; // ISO 8601
}

export interface SearchFilters {
  workspaceId?: string | null;
  collectionId?: string | null;
  tag?: string | null;
  dateFrom?: string | null; // YYYY-MM-DD or ISO
  dateTo?: string | null;
  includeArchived?: boolean;
}

export interface SearchResult {
  item: SavedPage | ArchiveEntry;
  score: number;
  matchedFields: string[];
  isArchived: boolean;
}

export interface ExportBundle {
  app: 'Tabora';
  version: string;
  exportedAt: string;
  data: {
    workspaces: Workspace[];
    savedPages: SavedPage[];
    collections: Collection[];
    tags: Tag[];
    notes: Note[];
    archiveEntries: ArchiveEntry[];
    tabSnapshots: TabSnapshot[];
    preferences: UserPreferences;
  };
}
