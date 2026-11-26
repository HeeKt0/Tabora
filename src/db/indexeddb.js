// @ts-check
import {
  getDefaultWorkspaces,
  getDefaultPreferences,
  createSavedPage,
  createArchiveEntry,
  createTag,
  normalizeUrl,
} from '../models/factories.js';

const DB_NAME = 'TaboraDB';
const DB_VERSION = 1;

export const STORES = {
  WORKSPACES: 'workspaces',
  SAVED_PAGES: 'savedPages',
  COLLECTIONS: 'collections',
  TAGS: 'tags',
  NOTES: 'notes',
  ARCHIVE_ENTRIES: 'archiveEntries',
  TAB_SNAPSHOTS: 'tabSnapshots',
  PREFERENCES: 'preferences',
  TAB_WORKSPACE_MAP: 'tabWorkspaceMap',
};

/** @type {Promise<IDBDatabase> | null} */
let dbPromise = null;

/**
 * Opens (and initializes/upgrades) the IndexedDB database.
 * @returns {Promise<IDBDatabase>}
 */
export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = /** @type {IDBOpenDBRequest} */ (event.target).result;

      if (!db.objectStoreNames.contains(STORES.WORKSPACES)) {
        const ws = db.createObjectStore(STORES.WORKSPACES, { keyPath: 'id' });
        ws.createIndex('name', 'name', { unique: false });
        ws.createIndex('sortOrder', 'sortOrder', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.SAVED_PAGES)) {
        const pg = db.createObjectStore(STORES.SAVED_PAGES, { keyPath: 'id' });
        pg.createIndex('workspaceId', 'workspaceId', { unique: false });
        pg.createIndex('normalizedUrl', 'normalizedUrl', { unique: false });
        pg.createIndex('savedAt', 'savedAt', { unique: false });
        pg.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.COLLECTIONS)) {
        const col = db.createObjectStore(STORES.COLLECTIONS, { keyPath: 'id' });
        col.createIndex('workspaceId', 'workspaceId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.TAGS)) {
        const tag = db.createObjectStore(STORES.TAGS, { keyPath: 'id' });
        tag.createIndex('name', 'name', { unique: true });
      }

      if (!db.objectStoreNames.contains(STORES.NOTES)) {
        const note = db.createObjectStore(STORES.NOTES, { keyPath: 'id' });
        note.createIndex('workspaceId', 'workspaceId', { unique: false });
        note.createIndex('pageId', 'pageId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.ARCHIVE_ENTRIES)) {
        const arc = db.createObjectStore(STORES.ARCHIVE_ENTRIES, { keyPath: 'id' });
        arc.createIndex('workspaceId', 'workspaceId', { unique: false });
        arc.createIndex('archivedAt', 'archivedAt', { unique: false });
        arc.createIndex('normalizedUrl', 'normalizedUrl', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.TAB_SNAPSHOTS)) {
        const snap = db.createObjectStore(STORES.TAB_SNAPSHOTS, { keyPath: 'id' });
        snap.createIndex('chromeTabId', 'chromeTabId', { unique: false });
        snap.createIndex('workspaceId', 'workspaceId', { unique: false });
        snap.createIndex('normalizedUrl', 'normalizedUrl', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.PREFERENCES)) {
        db.createObjectStore(STORES.PREFERENCES, { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains(STORES.TAB_WORKSPACE_MAP)) {
        db.createObjectStore(STORES.TAB_WORKSPACE_MAP, { keyPath: 'chromeTabId' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });

  return dbPromise;
}

/**
 * @template T
 * @param {string} storeName
 * @param {'readonly' | 'readwrite'} mode
 * @param {(store: IDBObjectStore) => IDBRequest<T>} op
 * @returns {Promise<T>}
 */
async function withStore(storeName, mode, op) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = op(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * @template T
 * @param {string} storeName
 * @returns {Promise<T[]>}
 */
export function getAll(storeName) {
  return withStore(storeName, 'readonly', (s) => s.getAll());
}

/**
 * @template T
 * @param {string} storeName
 * @param {IDBValidKey} key
 * @returns {Promise<T | undefined>}
 */
export function getByKey(storeName, key) {
  return withStore(storeName, 'readonly', (s) => s.get(key));
}

/**
 * @template T
 * @param {string} storeName
 * @param {T} item
 * @returns {Promise<IDBValidKey>}
 */
export function putItem(storeName, item) {
  return withStore(storeName, 'readwrite', (s) => s.put(item));
}

/**
 * @param {string} storeName
 * @param {IDBValidKey} key
 * @returns {Promise<undefined>}
 */
export function deleteByKey(storeName, key) {
  return withStore(storeName, 'readwrite', (s) => s.delete(key));
}

/**
 * @param {string} storeName
 * @returns {Promise<undefined>}
 */
export function clearStore(storeName) {
  return withStore(storeName, 'readwrite', (s) => s.clear());
}

/**
 * Ensures default workspaces and preferences exist on first run.
 */
export async function ensureSeeded() {
  const workspaces = await getAll(STORES.WORKSPACES);
  if (workspaces.length === 0) {
    const defaults = getDefaultWorkspaces();
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORES.WORKSPACES, 'readwrite');
      const store = tx.objectStore(STORES.WORKSPACES);
      for (const ws of defaults) store.put(ws);
      tx.oncomplete = () => resolve(undefined);
      tx.onerror = () => reject(tx.error);
    });
  }

  const prefs = await getByKey(STORES.PREFERENCES, 'user_preferences');
  if (!prefs) {
    await putItem(STORES.PREFERENCES, getDefaultPreferences());
  }
}

/**
 * Syncs tag records when saving/updating a page so tag autocomplete stays up to date.
 * @param {string[]} tagNames
 */
export async function syncTags(tagNames) {
  if (!tagNames || tagNames.length === 0) return;
  const existing = await getAll(STORES.TAGS);
  const existingNames = new Set(existing.map((t) => t.name));
  for (const raw of tagNames) {
    const clean = raw.trim().toLowerCase();
    if (clean && !existingNames.has(clean)) {
      await putItem(STORES.TAGS, createTag({ name: clean, displayName: raw.trim() }));
      existingNames.add(clean);
    }
  }
}

/**
 * Saves or updates a SavedPage and syncs its tags.
 * @param {Partial<import('../types/models').SavedPage> & { title: string, url: string }} pageInput
 * @returns {Promise<import('../types/models').SavedPage>}
 */
export async function savePageRecord(pageInput) {
  const page = createSavedPage(pageInput);
  await putItem(STORES.SAVED_PAGES, page);
  await syncTags(page.tags);
  return page;
}

/**
 * Records that a saved page was accessed from Tabora.
 * @param {string} pageId
 */
export async function recordPageAccess(pageId) {
  const page = await getByKey(STORES.SAVED_PAGES, pageId);
  if (!page) return null;
  const updated = {
    ...page,
    lastAccessedAt: new Date().toISOString(),
    accessCount: (page.accessCount || 0) + 1,
  };
  await putItem(STORES.SAVED_PAGES, updated);
  return updated;
}

/**
 * Archives a SavedPage without losing any of its saved information.
 * @param {string} pageId
 * @returns {Promise<import('../types/models').ArchiveEntry | null>}
 */
export async function archiveSavedPage(pageId) {
  const page = await getByKey(STORES.SAVED_PAGES, pageId);
  if (!page) return null;
  const entry = createArchiveEntry(page, 'page');
  await putItem(STORES.ARCHIVE_ENTRIES, entry);
  await deleteByKey(STORES.SAVED_PAGES, pageId);
  return entry;
}

/**
 * Archives a live tab snapshot without losing its metadata.
 * @param {import('../types/models').TabSnapshot} snapshot
 * @returns {Promise<import('../types/models').ArchiveEntry>}
 */
export async function archiveTabSnapshot(snapshot) {
  const entry = createArchiveEntry(snapshot, 'tab');
  await putItem(STORES.ARCHIVE_ENTRIES, entry);
  return entry;
}

/**
 * Restores an ArchiveEntry back into SavedPages.
 * @param {string} archiveId
 * @returns {Promise<import('../types/models').SavedPage | null>}
 */
export async function restoreArchiveEntry(archiveId) {
  const entry = await getByKey(STORES.ARCHIVE_ENTRIES, archiveId);
  if (!entry) return null;
  const restored = createSavedPage({
    id: entry.itemType === 'page' ? entry.originalId : undefined,
    title: entry.title,
    url: entry.url,
    favicon: entry.favicon,
    description: entry.description,
    workspaceId: entry.workspaceId || 'ws_personal',
    collectionIds: entry.collectionIds || [],
    tags: entry.tags || [],
    notes: entry.notes || '',
    savedAt: entry.savedAt,
    isArchived: false,
  });
  await putItem(STORES.SAVED_PAGES, restored);
  await deleteByKey(STORES.ARCHIVE_ENTRIES, archiveId);
  return restored;
}

/**
 * Gets all open-tab to workspace mappings.
 * @returns {Promise<Record<number, string>>}
 */
export async function getTabWorkspaceMap() {
  const rows = await getAll(STORES.TAB_WORKSPACE_MAP);
  /** @type {Record<number, string>} */
  const map = {};
  for (const row of rows) {
    map[row.chromeTabId] = row.workspaceId;
  }
  return map;
}

/**
 * Assigns a Chrome tab ID to a workspace.
 * @param {number} chromeTabId
 * @param {string} workspaceId
 * @param {string} [url]
 */
export async function setTabWorkspace(chromeTabId, workspaceId, url = '') {
  await putItem(STORES.TAB_WORKSPACE_MAP, {
    chromeTabId,
    workspaceId,
    normalizedUrl: normalizeUrl(url),
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Gets UserPreferences (guaranteed non-null after ensureSeeded).
 * @returns {Promise<import('../types/models').UserPreferences>}
 */
export async function getPreferences() {
  const prefs = await getByKey(STORES.PREFERENCES, 'user_preferences');
  return prefs || getDefaultPreferences();
}

/**
 * Updates UserPreferences.
 * @param {Partial<import('../types/models').UserPreferences>} patch
 * @returns {Promise<import('../types/models').UserPreferences>}
 */
export async function updatePreferences(patch) {
  const current = await getPreferences();
  const next = {
    ...current,
    ...patch,
    id: 'user_preferences',
    updatedAt: new Date().toISOString(),
  };
  await putItem(STORES.PREFERENCES, next);
  return next;
}

/**
 * Exports all structured data as an ExportBundle.
 * @returns {Promise<import('../types/models').ExportBundle>}
 */
export async function exportAllData() {
  const [
    workspaces,
    savedPages,
    collections,
    tags,
    notes,
    archiveEntries,
    tabSnapshots,
    preferences,
  ] = await Promise.all([
    getAll(STORES.WORKSPACES),
    getAll(STORES.SAVED_PAGES),
    getAll(STORES.COLLECTIONS),
    getAll(STORES.TAGS),
    getAll(STORES.NOTES),
    getAll(STORES.ARCHIVE_ENTRIES),
    getAll(STORES.TAB_SNAPSHOTS),
    getPreferences(),
  ]);

  return {
    app: 'Tabora',
    version: '1.0.0',
    exportedAt: new Date().toISOString(),
    data: {
      workspaces,
      savedPages,
      collections,
      tags,
      notes,
      archiveEntries,
      tabSnapshots,
      preferences,
    },
  };
}

/**
 * Imports an ExportBundle into IndexedDB.
 * @param {import('../types/models').ExportBundle} bundle
 * @param {'merge' | 'replace'} mode
 */
export async function importAllData(bundle, mode = 'merge') {
  if (mode === 'replace') {
    await Promise.all([
      clearStore(STORES.WORKSPACES),
      clearStore(STORES.SAVED_PAGES),
      clearStore(STORES.COLLECTIONS),
      clearStore(STORES.TAGS),
      clearStore(STORES.NOTES),
      clearStore(STORES.ARCHIVE_ENTRIES),
      clearStore(STORES.TAB_SNAPSHOTS),
    ]);
  }

  const d = bundle.data;
  const db = await openDB();
  const storeNames = [
    STORES.WORKSPACES,
    STORES.SAVED_PAGES,
    STORES.COLLECTIONS,
    STORES.TAGS,
    STORES.NOTES,
    STORES.ARCHIVE_ENTRIES,
    STORES.TAB_SNAPSHOTS,
    STORES.PREFERENCES,
  ];

  await new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, 'readwrite');
    for (const item of d.workspaces || []) tx.objectStore(STORES.WORKSPACES).put(item);
    for (const item of d.savedPages || []) tx.objectStore(STORES.SAVED_PAGES).put(item);
    for (const item of d.collections || []) tx.objectStore(STORES.COLLECTIONS).put(item);
    for (const item of d.tags || []) tx.objectStore(STORES.TAGS).put(item);
    for (const item of d.notes || []) tx.objectStore(STORES.NOTES).put(item);
    for (const item of d.archiveEntries || []) tx.objectStore(STORES.ARCHIVE_ENTRIES).put(item);
    for (const item of d.tabSnapshots || []) tx.objectStore(STORES.TAB_SNAPSHOTS).put(item);
    if (d.preferences && mode === 'replace') {
      tx.objectStore(STORES.PREFERENCES).put({ ...d.preferences, id: 'user_preferences' });
    }
    tx.oncomplete = () => resolve(undefined);
    tx.onerror = () => reject(tx.error);
  });

  await ensureSeeded();
}

/**
 * Completely deletes all local Tabora data and re-seeds default workspaces/preferences.
 */
export async function wipeAllData() {
  await Promise.all(Object.values(STORES).map((s) => clearStore(s)));
  await ensureSeeded();
}
