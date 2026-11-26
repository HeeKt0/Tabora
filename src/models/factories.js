// @ts-check

/**
 * Generates a unique, collision-resistant ID.
 * @param {string} [prefix]
 * @returns {string}
 */
export function createId(prefix = 'tm') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Normalizes a URL for duplicate detection (strips tracking params, hash, trailing slash).
 * @param {string} rawUrl
 * @returns {string}
 */
export function normalizeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const u = new URL(rawUrl.trim());
    const trackingParams = [
      'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
      'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'ref', 'ref_src'
    ];
    for (const p of trackingParams) {
      u.searchParams.delete(p);
    }
    u.hash = '';
    let pathname = u.pathname;
    if (pathname.length > 1 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }
    u.pathname = pathname;
    return u.toString().toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

/**
 * Extracts a safe hostname from a URL.
 * @param {string} rawUrl
 * @returns {string}
 */
export function getDomain(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * Default workspaces seeded on first initialization.
 * @returns {import('../types/models').Workspace[]}
 */
export function getDefaultWorkspaces() {
  const now = new Date().toISOString();
  return [
    {
      id: 'ws_personal',
      name: 'Personal',
      icon: '🏠',
      color: '#0066FF',
      description: 'Everyday life, personal reading, and bookmarks.',
      isDefault: true,
      notes: '',
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ws_research',
      name: 'Research',
      icon: '🔬',
      color: '#0EA5E9',
      description: 'Deep dives, papers, articles, and reference material.',
      isDefault: true,
      notes: '',
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ws_development',
      name: 'Development',
      icon: '💻',
      color: '#10B981',
      description: 'Code repositories, documentation, APIs, and tools.',
      isDefault: true,
      notes: '',
      sortOrder: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ws_learning',
      name: 'Learning',
      icon: '🎓',
      color: '#F59E0B',
      description: 'Tutorials, courses, guides, and skill-building.',
      isDefault: true,
      notes: '',
      sortOrder: 3,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ws_shopping',
      name: 'Shopping',
      icon: '🛍️',
      color: '#EC4899',
      description: 'Wishlists, product comparisons, and purchases.',
      isDefault: true,
      notes: '',
      sortOrder: 4,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

/**
 * Default UserPreferences.
 * @returns {import('../types/models').UserPreferences}
 */
export function getDefaultPreferences() {
  return {
    id: 'user_preferences',
    theme: 'system',
    accentColor: '#0066FF',
    density: 'comfortable',
    defaultWorkspaceId: 'ws_personal',
    defaultSort: 'newest',
    enableLocalSuggestions: true,
    enableSemanticSearch: false,
    semanticEndpoint: '',
    semanticApiKey: '',
    confirmBeforeBulkClose: true,
    showDashboardOpenTabs: true,
    showDashboardRecentSaved: true,
    showDashboardRecentAccessed: true,
    showDashboardWorkspaces: true,
    showDashboardArchive: true,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * @param {Partial<import('../types/models').SavedPage> & { title: string, url: string }} input
 * @returns {import('../types/models').SavedPage}
 */
export function createSavedPage(input) {
  const now = new Date().toISOString();
  const cleanTags = Array.from(
    new Set(
      (input.tags || [])
        .map((t) => String(t).trim().toLowerCase())
        .filter(Boolean)
    )
  );
  return {
    id: input.id || createId('pg'),
    title: (input.title || input.url || 'Untitled Page').trim(),
    url: (input.url || '').trim(),
    normalizedUrl: normalizeUrl(input.url || ''),
    favicon: input.favicon || '',
    description: (input.description || '').trim(),
    workspaceId: input.workspaceId || 'ws_personal',
    collectionIds: Array.isArray(input.collectionIds) ? [...input.collectionIds] : [],
    tags: cleanTags,
    notes: (input.notes || '').trim(),
    savedAt: input.savedAt || now,
    updatedAt: input.updatedAt || now,
    lastAccessedAt: input.lastAccessedAt ?? null,
    accessCount: typeof input.accessCount === 'number' ? input.accessCount : 0,
    isArchived: Boolean(input.isArchived),
    sourceTabId: input.sourceTabId ?? null,
  };
}

/**
 * @param {Partial<import('../types/models').Workspace> & { name: string }} input
 * @returns {import('../types/models').Workspace}
 */
export function createWorkspace(input) {
  const now = new Date().toISOString();
  return {
    id: input.id || createId('ws'),
    name: input.name.trim(),
    icon: input.icon || '📁',
    color: input.color || '#0066FF',
    description: (input.description || '').trim(),
    isDefault: Boolean(input.isDefault),
    notes: (input.notes || '').trim(),
    sortOrder: typeof input.sortOrder === 'number' ? input.sortOrder : 99,
    createdAt: input.createdAt || now,
    updatedAt: input.updatedAt || now,
  };
}

/**
 * @param {Partial<import('../types/models').Collection> & { name: string }} input
 * @returns {import('../types/models').Collection}
 */
export function createCollection(input) {
  const now = new Date().toISOString();
  return {
    id: input.id || createId('col'),
    name: input.name.trim(),
    description: (input.description || '').trim(),
    color: input.color || '#6366F1',
    workspaceId: input.workspaceId ?? null,
    createdAt: input.createdAt || now,
    updatedAt: input.updatedAt || now,
  };
}

/**
 * @param {Partial<import('../types/models').Tag> & { name: string }} input
 * @returns {import('../types/models').Tag}
 */
export function createTag(input) {
  const display = input.displayName || input.name.trim();
  return {
    id: input.id || createId('tag'),
    name: input.name.trim().toLowerCase(),
    displayName: display,
    color: input.color || '#6366F1',
    createdAt: input.createdAt || new Date().toISOString(),
  };
}

/**
 * @param {Partial<import('../types/models').Note> & { title: string, content: string }} input
 * @returns {import('../types/models').Note}
 */
export function createNote(input) {
  const now = new Date().toISOString();
  return {
    id: input.id || createId('note'),
    title: input.title.trim(),
    content: input.content,
    workspaceId: input.workspaceId ?? null,
    pageId: input.pageId ?? null,
    tags: Array.isArray(input.tags) ? [...input.tags] : [],
    createdAt: input.createdAt || now,
    updatedAt: input.updatedAt || now,
  };
}

/**
 * @param {Partial<import('../types/models').TabSnapshot> & { title: string, url: string }} input
 * @returns {import('../types/models').TabSnapshot}
 */
export function createTabSnapshot(input) {
  const now = new Date().toISOString();
  return {
    id: input.id || createId('tab'),
    chromeTabId: input.chromeTabId ?? null,
    windowId: input.windowId ?? null,
    title: (input.title || input.url || 'Untitled Tab').trim(),
    url: (input.url || '').trim(),
    normalizedUrl: normalizeUrl(input.url || ''),
    favicon: input.favicon || '',
    workspaceId: input.workspaceId ?? null,
    pinned: Boolean(input.pinned),
    audible: Boolean(input.audible),
    active: Boolean(input.active),
    capturedAt: input.capturedAt || now,
    lastActiveAt: input.lastActiveAt || now,
    closedAt: input.closedAt ?? null,
  };
}

/**
 * @param {import('../types/models').SavedPage | import('../types/models').TabSnapshot} source
 * @param {'page' | 'tab'} itemType
 * @returns {import('../types/models').ArchiveEntry}
 */
export function createArchiveEntry(source, itemType = 'page') {
  const now = new Date().toISOString();
  return {
    id: createId('arc'),
    itemType,
    originalId: source.id,
    title: source.title,
    url: source.url,
    normalizedUrl: source.normalizedUrl || normalizeUrl(source.url),
    favicon: source.favicon || '',
    description: 'description' in source ? source.description : '',
    workspaceId: source.workspaceId ?? 'ws_personal',
    collectionIds: 'collectionIds' in source ? [...source.collectionIds] : [],
    tags: 'tags' in source ? [...source.tags] : [],
    notes: 'notes' in source ? source.notes : '',
    savedAt: 'savedAt' in source ? source.savedAt : source.capturedAt,
    archivedAt: now,
  };
}
