// @ts-check
import {
  ensureSeeded,
  getAll,
  putItem,
  deleteByKey,
  STORES,
  savePageRecord,
  recordPageAccess,
  archiveSavedPage,
  archiveTabSnapshot,
  restoreArchiveEntry,
  getTabWorkspaceMap,
  setTabWorkspace,
  getPreferences,
  updatePreferences,
  exportAllData,
  importAllData,
  wipeAllData,
} from '../db/indexeddb.js';
import {
  createWorkspace,
  createCollection,
  createTabSnapshot,
  normalizeUrl,
} from '../models/factories.js';
import { searchMemory, parseNaturalLanguageQuery } from '../services/search.js';
import {
  getOpenTabs,
  switchToTab,
  closeTabs,
  openUrlInTab,
  detectDuplicateTabs,
  detectDuplicateSavedPages,
} from '../services/tabs.js';
import {
  buildSavedPagesCsv,
  validateImportBundle,
  triggerFileDownload,
} from '../services/export.js';

const state = {
  screen: 'dashboard',
  selectedWorkspaceId: null, // For workspace detail view
  workspaces: [],
  savedPages: [],
  collections: [],
  tags: [],
  archiveEntries: [],
  openTabs: [],
  tabWorkspaceMap: {},
  preferences: null,
  // Screen-specific UI state
  tabSearch: '',
  tabGroupBy: 'all', // 'all' | 'workspace' | 'window'
  selectedTabIds: new Set(),
  savedFilterWs: '',
  savedFilterCol: '',
  savedFilterTag: '',
  savedSort: 'newest',
  selectedPageIds: new Set(),
  searchQuery: '',
  searchWorkspaceId: '',
  searchCollectionId: '',
  searchTag: '',
  searchDateFrom: '',
  searchDateTo: '',
  searchIncludeArchived: true,
  cmdSelectedIndex: 0,
  cmdItems: [],
};

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 2400);
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str ?? '';
  return d.innerHTML;
}

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function wsMap() {
  return Object.fromEntries(state.workspaces.map((w) => [w.id, w]));
}

function applyThemeAndAppearance() {
  const prefs = state.preferences;
  if (!prefs) return;
  let theme = prefs.theme || 'system';
  if (theme === 'system') {
    theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-density', prefs.density || 'comfortable');
  if (prefs.accentColor) {
    document.documentElement.style.setProperty('--accent', prefs.accentColor);
  }
}

async function reloadData() {
  await ensureSeeded();
  const [ws, pages, cols, tags, archive, tabs, tabWs, prefs] = await Promise.all([
    getAll(STORES.WORKSPACES),
    getAll(STORES.SAVED_PAGES),
    getAll(STORES.COLLECTIONS),
    getAll(STORES.TAGS),
    getAll(STORES.ARCHIVE_ENTRIES),
    getOpenTabs(),
    getTabWorkspaceMap(),
    getPreferences(),
  ]);
  state.workspaces = ws.sort((a, b) => a.sortOrder - b.sortOrder);
  state.savedPages = pages;
  state.collections = cols;
  state.tags = tags;
  state.archiveEntries = archive.sort(
    (a, b) => new Date(b.archivedAt).getTime() - new Date(a.archivedAt).getTime()
  );
  state.openTabs = tabs.filter((t) => !(t.url || '').startsWith(chrome.runtime?.getURL?.('') || 'chrome-extension://tabora-self'));
  state.tabWorkspaceMap = tabWs;
  state.preferences = prefs;
  if (!state.savedSort) state.savedSort = prefs.defaultSort || 'newest';

  $('nav-badge-tabs').textContent = String(state.openTabs.length);
  $('nav-badge-saved').textContent = String(state.savedPages.length);
  $('nav-badge-archive').textContent = String(state.archiveEntries.length);

  applyThemeAndAppearance();
}

function navigate(screen, opts = {}) {
  state.screen = screen;
  if (opts.workspaceId !== undefined) state.selectedWorkspaceId = opts.workspaceId;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-screen') === screen);
  });
  render();
}

/* ---------------- Modal Helpers ---------------- */
function openModal(title, bodyEl, footerButtons = []) {
  $('modal-title').textContent = title;
  const body = $('modal-body');
  body.innerHTML = '';
  body.appendChild(bodyEl);
  const footer = $('modal-footer');
  footer.innerHTML = '';
  for (const btn of footerButtons) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = btn.className || 'btn-secondary';
    b.textContent = btn.label;
    b.addEventListener('click', btn.onClick);
    footer.appendChild(b);
  }
  $('generic-modal').classList.remove('hidden');
}

function closeModal() {
  $('generic-modal').classList.add('hidden');
}

function openPageModal(existing = null, defaults = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';
  wrap.innerHTML = `
    <div class="field-col">
      <label>Title</label>
      <input id="m-pg-title" class="input" type="text" value="${escapeHtml(existing?.title || defaults.title || '')}" />
    </div>
    <div class="field-col">
      <label>URL</label>
      <input id="m-pg-url" class="input" type="url" value="${escapeHtml(existing?.url || defaults.url || '')}" />
    </div>
    <div class="field-col">
      <label>Workspace</label>
      <select id="m-pg-ws" class="select"></select>
    </div>
    <div class="field-col">
      <label>Tags (comma separated)</label>
      <input id="m-pg-tags" class="input" type="text" value="${escapeHtml((existing?.tags || defaults.tags || []).join(', '))}" />
    </div>
    <div class="field-col">
      <label>Collections</label>
      <select id="m-pg-col" class="select">
        <option value="">None</option>
      </select>
    </div>
    <div class="field-col">
      <label>Description</label>
      <textarea id="m-pg-desc" class="textarea" rows="2">${escapeHtml(existing?.description || defaults.description || '')}</textarea>
    </div>
    <div class="field-col">
      <label>Notes</label>
      <textarea id="m-pg-notes" class="textarea" rows="3">${escapeHtml(existing?.notes || '')}</textarea>
    </div>
  `;

  const wsSel = /** @type {HTMLSelectElement} */ (wrap.querySelector('#m-pg-ws'));
  for (const ws of state.workspaces) {
    const o = document.createElement('option');
    o.value = ws.id;
    o.textContent = `${ws.icon} ${ws.name}`;
    wsSel.appendChild(o);
  }
  wsSel.value = existing?.workspaceId || defaults.workspaceId || state.preferences?.defaultWorkspaceId || 'ws_personal';

  const colSel = /** @type {HTMLSelectElement} */ (wrap.querySelector('#m-pg-col'));
  for (const c of state.collections) {
    const o = document.createElement('option');
    o.value = c.id;
    o.textContent = c.name;
    colSel.appendChild(o);
  }
  colSel.value = (existing?.collectionIds && existing.collectionIds[0]) || '';

  openModal(existing ? 'Edit Saved Page' : 'Save Page to Tabora', wrap, [
    { label: 'Cancel', className: 'btn-secondary', onClick: closeModal },
    {
      label: existing ? 'Save Changes' : 'Save Page',
      className: 'btn-primary',
      onClick: async () => {
        const title = /** @type {HTMLInputElement} */ (wrap.querySelector('#m-pg-title')).value.trim();
        const url = /** @type {HTMLInputElement} */ (wrap.querySelector('#m-pg-url')).value.trim();
        if (!url) return showToast('Please enter a valid URL.');
        const colVal = colSel.value;
        await savePageRecord({
          id: existing?.id,
          title: title || url,
          url,
          favicon: existing?.favicon || defaults.favicon || '',
          workspaceId: wsSel.value,
          collectionIds: colVal ? [colVal] : [],
          tags: /** @type {HTMLInputElement} */ (wrap.querySelector('#m-pg-tags')).value
            .split(',').map((t) => t.trim()).filter(Boolean),
          description: /** @type {HTMLTextAreaElement} */ (wrap.querySelector('#m-pg-desc')).value.trim(),
          notes: /** @type {HTMLTextAreaElement} */ (wrap.querySelector('#m-pg-notes')).value.trim(),
          savedAt: existing?.savedAt,
          lastAccessedAt: existing?.lastAccessedAt,
          accessCount: existing?.accessCount,
        });
        closeModal();
        await reloadData();
        render();
        showToast(existing ? 'Page updated.' : 'Page saved to Tabora!');
      },
    },
  ]);
}

function openWorkspaceModal(existing = null) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';
  wrap.innerHTML = `
    <div class="field-col">
      <label>Workspace Name</label>
      <input id="m-ws-name" class="input" type="text" value="${escapeHtml(existing?.name || '')}" placeholder="e.g. Blender 3D" />
    </div>
    <div class="field-col">
      <label>Icon (Emoji)</label>
      <input id="m-ws-icon" class="input" type="text" value="${escapeHtml(existing?.icon || '🚀')}" />
    </div>
    <div class="field-col">
      <label>Color</label>
      <input id="m-ws-color" class="input" type="color" value="${escapeHtml(existing?.color || '#0066FF')}" />
    </div>
    <div class="field-col">
      <label>Description</label>
      <textarea id="m-ws-desc" class="textarea" rows="2">${escapeHtml(existing?.description || '')}</textarea>
    </div>
  `;
  openModal(existing ? 'Edit Workspace' : 'New Workspace', wrap, [
    { label: 'Cancel', className: 'btn-secondary', onClick: closeModal },
    {
      label: existing ? 'Save Workspace' : 'Create Workspace',
      className: 'btn-primary',
      onClick: async () => {
        const name = /** @type {HTMLInputElement} */ (wrap.querySelector('#m-ws-name')).value.trim();
        if (!name) return showToast('Workspace name is required.');
        const ws = createWorkspace({
          ...(existing || {}),
          name,
          icon: /** @type {HTMLInputElement} */ (wrap.querySelector('#m-ws-icon')).value.trim() || '📁',
          color: /** @type {HTMLInputElement} */ (wrap.querySelector('#m-ws-color')).value || '#0066FF',
          description: /** @type {HTMLTextAreaElement} */ (wrap.querySelector('#m-ws-desc')).value.trim(),
        });
        await putItem(STORES.WORKSPACES, ws);
        closeModal();
        await reloadData();
        render();
        showToast(existing ? 'Workspace updated.' : 'Workspace created!');
      },
    },
  ]);
}

function openCollectionModal() {
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';
  wrap.innerHTML = `
    <div class="field-col">
      <label>Collection Name</label>
      <input id="m-col-name" class="input" type="text" placeholder="e.g. Blender Animation Tutorials" />
    </div>
    <div class="field-col">
      <label>Description</label>
      <textarea id="m-col-desc" class="textarea" rows="2"></textarea>
    </div>
  `;
  openModal('New Collection', wrap, [
    { label: 'Cancel', className: 'btn-secondary', onClick: closeModal },
    {
      label: 'Create Collection',
      className: 'btn-primary',
      onClick: async () => {
        const name = /** @type {HTMLInputElement} */ (wrap.querySelector('#m-col-name')).value.trim();
        if (!name) return showToast('Collection name is required.');
        await putItem(STORES.COLLECTIONS, createCollection({
          name,
          description: /** @type {HTMLTextAreaElement} */ (wrap.querySelector('#m-col-desc')).value.trim(),
        }));
        closeModal();
        await reloadData();
        render();
        showToast('Collection created!');
      },
    },
  ]);
}

/* ---------------- Reusable Row Builders ---------------- */
function buildTabRow(tab, opts = {}) {
  const row = document.createElement('div');
  row.className = 'item-row';
  const map = wsMap();
  const wsId = state.tabWorkspaceMap[tab.id] || state.preferences?.defaultWorkspaceId || 'ws_personal';
  const ws = map[wsId];

  if (opts.selectable) {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.selectedTabIds.has(tab.id);
    cb.addEventListener('change', () => {
      if (cb.checked) state.selectedTabIds.add(tab.id);
      else state.selectedTabIds.delete(tab.id);
      render();
    });
    row.appendChild(cb);
  }

  const img = document.createElement('img');
  img.className = 'item-favicon';
  img.src = tab.favIconUrl || '../../icons/icon32.png';
  img.onerror = () => { img.src = '../../icons/icon32.png'; };
  row.appendChild(img);

  const main = document.createElement('div');
  main.className = 'item-main';
  const title = document.createElement('div');
  title.className = 'item-title';
  title.textContent = (tab.pinned ? '📌 ' : '') + (tab.audible ? '🔊 ' : '') + (tab.title || tab.url);
  title.addEventListener('click', () => switchToTab(tab.id, tab.windowId));

  const sub = document.createElement('div');
  sub.className = 'item-sub';
  sub.textContent = tab.url || '';

  main.appendChild(title);
  main.appendChild(sub);
  row.appendChild(main);

  if (opts.showWorkspaceSelect) {
    const sel = document.createElement('select');
    sel.className = 'select';
    for (const w of state.workspaces) {
      const o = document.createElement('option');
      o.value = w.id;
      o.textContent = `${w.icon} ${w.name}`;
      sel.appendChild(o);
    }
    sel.value = wsId;
    sel.addEventListener('change', async () => {
      await setTabWorkspace(tab.id, sel.value, tab.url || '');
      state.tabWorkspaceMap[tab.id] = sel.value;
      showToast(`Moved tab to ${map[sel.value]?.name || 'workspace'}`);
    });
    row.appendChild(sel);
  } else if (ws) {
    const chip = document.createElement('span');
    chip.className = 'ws-chip';
    chip.textContent = `${ws.icon} ${ws.name}`;
    row.appendChild(chip);
  }

  const actions = document.createElement('div');
  actions.className = 'item-actions';

  const saveBtn = document.createElement('button');
  saveBtn.className = 'btn-secondary-sm';
  saveBtn.textContent = 'Save';
  saveBtn.addEventListener('click', () => {
    openPageModal(null, {
      title: tab.title,
      url: tab.url,
      favicon: tab.favIconUrl,
      workspaceId: wsId,
    });
  });

  const arcBtn = document.createElement('button');
  arcBtn.className = 'btn-secondary-sm';
  arcBtn.textContent = 'Archive';
  arcBtn.addEventListener('click', async () => {
    const snap = createTabSnapshot({
      chromeTabId: tab.id,
      windowId: tab.windowId,
      title: tab.title || tab.url,
      url: tab.url || '',
      favicon: tab.favIconUrl || '',
      workspaceId: wsId,
    });
    await archiveTabSnapshot(snap);
    await reloadData();
    render();
    showToast('Tab archived without losing its details.');
  });

  const closeBtn = document.createElement('button');
  closeBtn.className = 'btn-secondary-sm';
  closeBtn.textContent = '✕';
  closeBtn.title = 'Close tab';
  closeBtn.addEventListener('click', async () => {
    await closeTabs([tab.id]);
    await reloadData();
    render();
  });

  actions.appendChild(saveBtn);
  actions.appendChild(arcBtn);
  actions.appendChild(closeBtn);
  row.appendChild(actions);

  return row;
}

function buildSavedPageRow(page, opts = {}) {
  const row = document.createElement('div');
  row.className = 'item-row';
  const map = wsMap();
  const ws = map[page.workspaceId];

  if (opts.selectable) {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.selectedPageIds.has(page.id);
    cb.addEventListener('change', () => {
      if (cb.checked) state.selectedPageIds.add(page.id);
      else state.selectedPageIds.delete(page.id);
      render();
    });
    row.appendChild(cb);
  }

  const img = document.createElement('img');
  img.className = 'item-favicon';
  img.src = page.favicon || '../../icons/icon32.png';
  img.onerror = () => { img.src = '../../icons/icon32.png'; };
  row.appendChild(img);

  const main = document.createElement('div');
  main.className = 'item-main';

  const title = document.createElement('div');
  title.className = 'item-title';
  title.textContent = page.title;
  title.addEventListener('click', async () => {
    await recordPageAccess(page.id);
    await openUrlInTab(page.url, true);
    await reloadData();
    render();
  });

  const sub = document.createElement('div');
  sub.className = 'item-sub';
  sub.textContent = `${page.url} · Saved ${formatDate(page.savedAt)}${page.notes ? ' · 📝 ' + page.notes : ''}`;

  main.appendChild(title);
  main.appendChild(sub);

  if (page.tags && page.tags.length > 0) {
    const tagsEl = document.createElement('div');
    tagsEl.className = 'item-tags';
    for (const t of page.tags) {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      chip.textContent = `#${t}`;
      tagsEl.appendChild(chip);
    }
    main.appendChild(tagsEl);
  }

  row.appendChild(main);

  if (ws) {
    const wsChip = document.createElement('span');
    wsChip.className = 'ws-chip';
    wsChip.textContent = `${ws.icon} ${ws.name}`;
    row.appendChild(wsChip);
  }

  const actions = document.createElement('div');
  actions.className = 'item-actions';

  const editBtn = document.createElement('button');
  editBtn.className = 'btn-secondary-sm';
  editBtn.textContent = 'Edit';
  editBtn.addEventListener('click', () => openPageModal(page));

  const arcBtn = document.createElement('button');
  arcBtn.className = 'btn-secondary-sm';
  arcBtn.textContent = 'Archive';
  arcBtn.addEventListener('click', async () => {
    await archiveSavedPage(page.id);
    await reloadData();
    render();
    showToast('Moved to Archive.');
  });

  actions.appendChild(editBtn);
  actions.appendChild(arcBtn);
  row.appendChild(actions);
  return row;
}

/* ---------------- Screen Renderers ---------------- */
function renderDashboard(root) {
  const prefs = state.preferences;
  const stats = document.createElement('div');
  stats.className = 'stats-grid';
  stats.innerHTML = `
    <div class="stat-card"><div class="label">Open Tabs</div><div class="value">${state.openTabs.length}</div></div>
    <div class="stat-card"><div class="label">Saved Pages</div><div class="value">${state.savedPages.length}</div></div>
    <div class="stat-card"><div class="label">Workspaces</div><div class="value">${state.workspaces.length}</div></div>
    <div class="stat-card"><div class="label">Archived</div><div class="value">${state.archiveEntries.length}</div></div>
  `;
  root.appendChild(stats);

  const grid = document.createElement('div');
  grid.className = 'dashboard-grid';

  if (prefs.showDashboardOpenTabs) {
    const p = document.createElement('section');
    p.className = 'panel';
    p.innerHTML = `<div class="panel-header"><h2 class="panel-title">Currently Open Tabs</h2><button class="btn-secondary-sm" data-go="tabs">View All</button></div>`;
    p.querySelector('[data-go]').addEventListener('click', () => navigate('tabs'));
    const list = document.createElement('div');
    list.className = 'item-list';
    for (const tab of state.openTabs.slice(0, 6)) {
      list.appendChild(buildTabRow(tab));
    }
    if (state.openTabs.length === 0) {
      list.innerHTML = `<div class="item-sub">No open tabs detected.</div>`;
    }
    p.appendChild(list);
    grid.appendChild(p);
  }

  if (prefs.showDashboardWorkspaces) {
    const p = document.createElement('section');
    p.className = 'panel';
    p.innerHTML = `<div class="panel-header"><h2 class="panel-title">Active Workspaces</h2><button class="btn-secondary-sm" data-go="workspaces">Manage</button></div>`;
    p.querySelector('[data-go]').addEventListener('click', () => navigate('workspaces'));
    const list = document.createElement('div');
    list.className = 'item-list';
    for (const ws of state.workspaces) {
      const savedCount = state.savedPages.filter((pg) => pg.workspaceId === ws.id).length;
      const openCount = state.openTabs.filter(
        (t) => (state.tabWorkspaceMap[t.id] || prefs.defaultWorkspaceId) === ws.id
      ).length;
      const row = document.createElement('div');
      row.className = 'item-row';
      row.style.cursor = 'pointer';
      row.innerHTML = `
        <span style="font-size:18px">${escapeHtml(ws.icon)}</span>
        <div class="item-main">
          <div class="item-title">${escapeHtml(ws.name)}</div>
          <div class="item-sub">${openCount} open tabs · ${savedCount} saved pages</div>
        </div>
      `;
      row.addEventListener('click', () => navigate('workspaces', { workspaceId: ws.id }));
      list.appendChild(row);
    }
    p.appendChild(list);
    grid.appendChild(p);
  }

  if (prefs.showDashboardRecentSaved) {
    const p = document.createElement('section');
    p.className = 'panel';
    p.innerHTML = `<div class="panel-header"><h2 class="panel-title">Recently Saved Pages</h2><button class="btn-secondary-sm" data-go="saved">View All</button></div>`;
    p.querySelector('[data-go]').addEventListener('click', () => navigate('saved'));
    const list = document.createElement('div');
    list.className = 'item-list';
    const recent = [...state.savedPages]
      .sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime())
      .slice(0, 5);
    for (const pg of recent) list.appendChild(buildSavedPageRow(pg));
    if (recent.length === 0) list.innerHTML = `<div class="item-sub">Save your first page using "+ Save Page" or the popup.</div>`;
    p.appendChild(list);
    grid.appendChild(p);
  }

  if (prefs.showDashboardRecentAccessed) {
    const p = document.createElement('section');
    p.className = 'panel';
    p.innerHTML = `<div class="panel-header"><h2 class="panel-title">Recently Accessed in Tabora</h2></div>`;
    const list = document.createElement('div');
    list.className = 'item-list';
    const accessed = state.savedPages
      .filter((pg) => pg.lastAccessedAt)
      .sort((a, b) => new Date(b.lastAccessedAt).getTime() - new Date(a.lastAccessedAt).getTime())
      .slice(0, 5);
    for (const pg of accessed) list.appendChild(buildSavedPageRow(pg));
    if (accessed.length === 0) list.innerHTML = `<div class="item-sub">Pages you open from Tabora appear here.</div>`;
    p.appendChild(list);
    grid.appendChild(p);
  }

  if (prefs.showDashboardArchive) {
    const p = document.createElement('section');
    p.className = 'panel';
    p.innerHTML = `<div class="panel-header"><h2 class="panel-title">Recently Archived Items</h2><button class="btn-secondary-sm" data-go="archive">View Archive</button></div>`;
    p.querySelector('[data-go]').addEventListener('click', () => navigate('archive'));
    const list = document.createElement('div');
    list.className = 'item-list';
    for (const a of state.archiveEntries.slice(0, 4)) {
      const row = document.createElement('div');
      row.className = 'item-row';
      row.innerHTML = `
        <div class="item-main">
          <div class="item-title">${escapeHtml(a.title)}</div>
          <div class="item-sub">Archived ${formatDate(a.archivedAt)} · ${escapeHtml(a.url)}</div>
        </div>
      `;
      list.appendChild(row);
    }
    if (state.archiveEntries.length === 0) list.innerHTML = `<div class="item-sub">No archived items yet.</div>`;
    p.appendChild(list);
    grid.appendChild(p);
  }

  root.appendChild(grid);
}

function renderAllTabs(root) {
  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar';
  toolbar.innerHTML = `
    <div class="toolbar-group">
      <input id="tabs-filter-q" class="input" type="text" placeholder="Filter tabs by title or URL..." value="${escapeHtml(state.tabSearch)}" />
      <select id="tabs-group-by" class="select">
        <option value="all">Flat List</option>
        <option value="workspace">Group by Workspace</option>
        <option value="window">Group by Window</option>
      </select>
    </div>
    <div class="toolbar-group">
      <button id="tabs-select-all" class="btn-secondary-sm" type="button">Select All</button>
    </div>
  `;
  toolbar.querySelector('#tabs-group-by').value = state.tabGroupBy;
  toolbar.querySelector('#tabs-filter-q').addEventListener('input', (e) => {
    state.tabSearch = e.target.value;
    render();
  });
  toolbar.querySelector('#tabs-group-by').addEventListener('change', (e) => {
    state.tabGroupBy = e.target.value;
    render();
  });
  toolbar.querySelector('#tabs-select-all').addEventListener('click', () => {
    if (state.selectedTabIds.size === state.openTabs.length) {
      state.selectedTabIds.clear();
    } else {
      state.openTabs.forEach((t) => state.selectedTabIds.add(t.id));
    }
    render();
  });
  root.appendChild(toolbar);

  // Duplicate detection banner
  const dups = detectDuplicateTabs(state.openTabs);
  if (dups.length > 0) {
    const banner = document.createElement('div');
    banner.className = 'banner';
    const extraCount = dups.reduce((acc, g) => acc + (g.tabs.length - 1), 0);
    banner.innerHTML = `
      <div><strong>${dups.length} duplicate URL group(s) detected</strong> (${extraCount} extra open tabs).</div>
      <button id="btn-close-dups" class="btn-secondary-sm" type="button">Review & Close Duplicates</button>
    `;
    banner.querySelector('#btn-close-dups').addEventListener('click', () => {
      const toClose = dups.flatMap((g) => g.tabs.slice(1).map((t) => t.id));
      const body = document.createElement('div');
      body.textContent = `Close ${toClose.length} duplicate tab(s) while keeping the first tab in each group open?`;
      openModal('Confirm Close Duplicate Tabs', body, [
        { label: 'Cancel', className: 'btn-secondary', onClick: closeModal },
        {
          label: `Close ${toClose.length} Tabs`,
          className: 'btn-danger',
          onClick: async () => {
            await closeTabs(toClose);
            closeModal();
            await reloadData();
            render();
            showToast(`Closed ${toClose.length} duplicate tabs.`);
          },
        },
      ]);
    });
    root.appendChild(banner);
  }

  // Bulk action bar
  if (state.selectedTabIds.size > 0) {
    const bulk = document.createElement('div');
    bulk.className = 'bulk-bar';
    bulk.innerHTML = `
      <div><strong>${state.selectedTabIds.size}</strong> tab(s) selected</div>
      <div class="toolbar-group">
        <select id="bulk-tab-ws" class="select"></select>
        <button id="bulk-tab-move" class="btn-secondary-sm" type="button">Move Workspace</button>
        <button id="bulk-tab-save" class="btn-secondary-sm" type="button">Save All</button>
        <button id="bulk-tab-close" class="btn-danger" type="button">Close Selected</button>
      </div>
    `;
    const wsSel = bulk.querySelector('#bulk-tab-ws');
    for (const w of state.workspaces) {
      const o = document.createElement('option');
      o.value = w.id;
      o.textContent = `${w.icon} ${w.name}`;
      wsSel.appendChild(o);
    }
    bulk.querySelector('#bulk-tab-move').addEventListener('click', async () => {
      for (const id of state.selectedTabIds) {
        const t = state.openTabs.find((x) => x.id === id);
        await setTabWorkspace(id, wsSel.value, t?.url || '');
      }
      state.selectedTabIds.clear();
      await reloadData();
      render();
      showToast('Moved selected tabs.');
    });
    bulk.querySelector('#bulk-tab-save').addEventListener('click', async () => {
      for (const id of state.selectedTabIds) {
        const t = state.openTabs.find((x) => x.id === id);
        if (t && t.url) {
          await savePageRecord({
            title: t.title || t.url,
            url: t.url,
            favicon: t.favIconUrl || '',
            workspaceId: state.tabWorkspaceMap[t.id] || state.preferences.defaultWorkspaceId,
          });
        }
      }
      state.selectedTabIds.clear();
      await reloadData();
      render();
      showToast('Saved selected tabs to memory.');
    });
    bulk.querySelector('#bulk-tab-close').addEventListener('click', async () => {
      const ids = Array.from(state.selectedTabIds);
      const doClose = async () => {
        await closeTabs(ids);
        state.selectedTabIds.clear();
        closeModal();
        await reloadData();
        render();
        showToast(`Closed ${ids.length} tabs.`);
      };
      if (state.preferences.confirmBeforeBulkClose) {
        const body = document.createElement('div');
        body.textContent = `Are you sure you want to close ${ids.length} selected tab(s)?`;
        openModal('Confirm Bulk Close', body, [
          { label: 'Cancel', className: 'btn-secondary', onClick: closeModal },
          { label: `Close ${ids.length} Tabs`, className: 'btn-danger', onClick: doClose },
        ]);
      } else {
        await doClose();
      }
    });
    root.appendChild(bulk);
  }

  const q = state.tabSearch.trim().toLowerCase();
  const filtered = state.openTabs.filter(
    (t) => !q || (t.title || '').toLowerCase().includes(q) || (t.url || '').toLowerCase().includes(q)
  );

  if (state.tabGroupBy === 'workspace') {
    const map = wsMap();
    const groups = new Map();
    for (const t of filtered) {
      const wsId = state.tabWorkspaceMap[t.id] || state.preferences.defaultWorkspaceId || 'ws_personal';
      if (!groups.has(wsId)) groups.set(wsId, []);
      groups.get(wsId).push(t);
    }
    for (const [wsId, list] of groups.entries()) {
      const ws = map[wsId];
      const p = document.createElement('section');
      p.className = 'panel';
      p.innerHTML = `<div class="panel-header"><h2 class="panel-title">${ws ? escapeHtml(ws.icon + ' ' + ws.name) : 'Workspace'} (${list.length})</h2></div>`;
      const il = document.createElement('div');
      il.className = 'item-list';
      list.forEach((t) => il.appendChild(buildTabRow(t, { selectable: true, showWorkspaceSelect: true })));
      p.appendChild(il);
      root.appendChild(p);
    }
  } else if (state.tabGroupBy === 'window') {
    const groups = new Map();
    for (const t of filtered) {
      if (!groups.has(t.windowId)) groups.set(t.windowId, []);
      groups.get(t.windowId).push(t);
    }
    let idx = 1;
    for (const [, list] of groups.entries()) {
      const p = document.createElement('section');
      p.className = 'panel';
      p.innerHTML = `<div class="panel-header"><h2 class="panel-title">Window ${idx++} (${list.length})</h2></div>`;
      const il = document.createElement('div');
      il.className = 'item-list';
      list.forEach((t) => il.appendChild(buildTabRow(t, { selectable: true, showWorkspaceSelect: true })));
      p.appendChild(il);
      root.appendChild(p);
    }
  } else {
    const p = document.createElement('section');
    p.className = 'panel';
    const il = document.createElement('div');
    il.className = 'item-list';
    filtered.forEach((t) => il.appendChild(buildTabRow(t, { selectable: true, showWorkspaceSelect: true })));
    if (filtered.length === 0) il.innerHTML = `<div class="item-sub">No matching open tabs.</div>`;
    p.appendChild(il);
    root.appendChild(p);
  }
}

function renderSavedPages(root) {
  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar';
  toolbar.innerHTML = `
    <div class="toolbar-group">
      <select id="sp-ws" class="select"><option value="">All Workspaces</option></select>
      <select id="sp-col" class="select"><option value="">All Collections</option></select>
      <select id="sp-tag" class="select"><option value="">All Tags</option></select>
      <select id="sp-sort" class="select">
        <option value="newest">Newest First</option>
        <option value="oldest">Oldest First</option>
        <option value="title_asc">Title A–Z</option>
        <option value="last_accessed">Recently Accessed</option>
        <option value="most_accessed">Most Accessed</option>
      </select>
    </div>
    <div class="toolbar-group">
      <button id="sp-new-col" class="btn-secondary-sm" type="button">+ Collection</button>
      <button id="sp-new-page" class="btn-primary" type="button">+ Save Page</button>
    </div>
  `;
  const wsSel = toolbar.querySelector('#sp-ws');
  state.workspaces.forEach((w) => {
    const o = document.createElement('option');
    o.value = w.id;
    o.textContent = `${w.icon} ${w.name}`;
    wsSel.appendChild(o);
  });
  wsSel.value = state.savedFilterWs;

  const colSel = toolbar.querySelector('#sp-col');
  state.collections.forEach((c) => {
    const o = document.createElement('option');
    o.value = c.id;
    o.textContent = c.name;
    colSel.appendChild(o);
  });
  colSel.value = state.savedFilterCol;

  const tagSel = toolbar.querySelector('#sp-tag');
  state.tags.forEach((t) => {
    const o = document.createElement('option');
    o.value = t.name;
    o.textContent = `#${t.name}`;
    tagSel.appendChild(o);
  });
  tagSel.value = state.savedFilterTag;

  toolbar.querySelector('#sp-sort').value = state.savedSort;

  wsSel.addEventListener('change', (e) => { state.savedFilterWs = e.target.value; render(); });
  colSel.addEventListener('change', (e) => { state.savedFilterCol = e.target.value; render(); });
  tagSel.addEventListener('change', (e) => { state.savedFilterTag = e.target.value; render(); });
  toolbar.querySelector('#sp-sort').addEventListener('change', (e) => { state.savedSort = e.target.value; render(); });
  toolbar.querySelector('#sp-new-col').addEventListener('click', openCollectionModal);
  toolbar.querySelector('#sp-new-page').addEventListener('click', () => openPageModal(null));
  root.appendChild(toolbar);

  // Duplicate saved pages check
  const dups = detectDuplicateSavedPages(state.savedPages);
  if (dups.length > 0) {
    const b = document.createElement('div');
    b.className = 'banner';
    b.innerHTML = `<div><strong>${dups.length} duplicate saved URL(s)</strong> found in memory.</div>`;
    const btn = document.createElement('button');
    btn.className = 'btn-secondary-sm';
    btn.textContent = 'Remove Older Duplicates';
    btn.addEventListener('click', async () => {
      for (const g of dups) {
        const sorted = [...g.pages].sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());
        for (const extra of sorted.slice(1)) {
          await deleteByKey(STORES.SAVED_PAGES, extra.id);
        }
      }
      await reloadData();
      render();
      showToast('Removed duplicate saved pages.');
    });
    b.appendChild(btn);
    root.appendChild(b);
  }

  // Bulk bar
  if (state.selectedPageIds.size > 0) {
    const bulk = document.createElement('div');
    bulk.className = 'bulk-bar';
    bulk.innerHTML = `
      <div><strong>${state.selectedPageIds.size}</strong> page(s) selected</div>
      <div class="toolbar-group">
        <select id="bulk-pg-ws" class="select"></select>
        <button id="bulk-pg-move" class="btn-secondary-sm" type="button">Move Workspace</button>
        <button id="bulk-pg-archive" class="btn-secondary-sm" type="button">Archive</button>
        <button id="bulk-pg-delete" class="btn-danger" type="button">Delete</button>
      </div>
    `;
    const wsBulk = bulk.querySelector('#bulk-pg-ws');
    state.workspaces.forEach((w) => {
      const o = document.createElement('option');
      o.value = w.id;
      o.textContent = `${w.icon} ${w.name}`;
      wsBulk.appendChild(o);
    });
    bulk.querySelector('#bulk-pg-move').addEventListener('click', async () => {
      for (const id of state.selectedPageIds) {
        const pg = state.savedPages.find((p) => p.id === id);
        if (pg) await savePageRecord({ ...pg, workspaceId: wsBulk.value });
      }
      state.selectedPageIds.clear();
      await reloadData();
      render();
      showToast('Moved selected pages.');
    });
    bulk.querySelector('#bulk-pg-archive').addEventListener('click', async () => {
      for (const id of state.selectedPageIds) await archiveSavedPage(id);
      state.selectedPageIds.clear();
      await reloadData();
      render();
      showToast('Archived selected pages.');
    });
    bulk.querySelector('#bulk-pg-delete').addEventListener('click', async () => {
      for (const id of state.selectedPageIds) await deleteByKey(STORES.SAVED_PAGES, id);
      state.selectedPageIds.clear();
      await reloadData();
      render();
      showToast('Deleted selected pages.');
    });
    root.appendChild(bulk);
  }

  let list = state.savedPages.filter((p) => {
    if (state.savedFilterWs && p.workspaceId !== state.savedFilterWs) return false;
    if (state.savedFilterCol && !(p.collectionIds || []).includes(state.savedFilterCol)) return false;
    if (state.savedFilterTag && !(p.tags || []).includes(state.savedFilterTag)) return false;
    return true;
  });

  list = [...list].sort((a, b) => {
    if (state.savedSort === 'oldest') return new Date(a.savedAt).getTime() - new Date(b.savedAt).getTime();
    if (state.savedSort === 'title_asc') return a.title.localeCompare(b.title);
    if (state.savedSort === 'last_accessed') {
      return new Date(b.lastAccessedAt || 0).getTime() - new Date(a.lastAccessedAt || 0).getTime();
    }
    if (state.savedSort === 'most_accessed') return (b.accessCount || 0) - (a.accessCount || 0);
    return new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime();
  });

  const panel = document.createElement('section');
  panel.className = 'panel';
  const il = document.createElement('div');
  il.className = 'item-list';
  list.forEach((p) => il.appendChild(buildSavedPageRow(p, { selectable: true })));
  if (list.length === 0) il.innerHTML = `<div class="item-sub">No saved pages match these filters.</div>`;
  panel.appendChild(il);
  root.appendChild(panel);
}

function renderWorkspaces(root) {
  if (state.selectedWorkspaceId) {
    const ws = state.workspaces.find((w) => w.id === state.selectedWorkspaceId);
    if (!ws) {
      state.selectedWorkspaceId = null;
      return renderWorkspaces(root);
    }

    const head = document.createElement('div');
    head.className = 'toolbar';
    head.innerHTML = `
      <div class="toolbar-group">
        <button id="ws-back" class="btn-secondary-sm" type="button">← All Workspaces</button>
        <span style="font-size:20px">${escapeHtml(ws.icon)}</span>
        <strong>${escapeHtml(ws.name)}</strong>
        <span class="item-sub">${escapeHtml(ws.description)}</span>
      </div>
      <div class="toolbar-group">
        <button id="ws-edit" class="btn-secondary-sm" type="button">Edit</button>
        ${!ws.isDefault ? '<button id="ws-del" class="btn-danger" type="button">Delete</button>' : ''}
      </div>
    `;
    head.querySelector('#ws-back').addEventListener('click', () => { state.selectedWorkspaceId = null; render(); });
    head.querySelector('#ws-edit').addEventListener('click', () => openWorkspaceModal(ws));
    if (!ws.isDefault) {
      head.querySelector('#ws-del').addEventListener('click', async () => {
        await deleteByKey(STORES.WORKSPACES, ws.id);
        state.selectedWorkspaceId = null;
        await reloadData();
        render();
        showToast('Workspace deleted.');
      });
    }
    root.appendChild(head);

    // Workspace Notes
    const notesPanel = document.createElement('section');
    notesPanel.className = 'panel';
    notesPanel.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">Workspace Notes</h2>
        <button id="ws-save-notes" class="btn-primary" type="button">Save Notes</button>
      </div>
      <textarea id="ws-notes-area" class="textarea" rows="4" placeholder="Write research notes, goals, or context for ${escapeHtml(ws.name)}...">${escapeHtml(ws.notes || '')}</textarea>
    `;
    notesPanel.querySelector('#ws-save-notes').addEventListener('click', async () => {
      const notes = /** @type {HTMLTextAreaElement} */ (notesPanel.querySelector('#ws-notes-area')).value;
      await putItem(STORES.WORKSPACES, { ...ws, notes, updatedAt: new Date().toISOString() });
      await reloadData();
      showToast('Workspace notes saved.');
    });
    root.appendChild(notesPanel);

    // Associated Open Tabs
    const openInWs = state.openTabs.filter(
      (t) => (state.tabWorkspaceMap[t.id] || state.preferences.defaultWorkspaceId) === ws.id
    );
    const tabsPanel = document.createElement('section');
    tabsPanel.className = 'panel';
    tabsPanel.innerHTML = `<div class="panel-header"><h2 class="panel-title">Associated Open Tabs (${openInWs.length})</h2></div>`;
    const tabList = document.createElement('div');
    tabList.className = 'item-list';
    openInWs.forEach((t) => tabList.appendChild(buildTabRow(t)));
    if (openInWs.length === 0) tabList.innerHTML = `<div class="item-sub">No open tabs assigned to this workspace.</div>`;
    tabsPanel.appendChild(tabList);
    root.appendChild(tabsPanel);

    // Saved Pages in Workspace
    const savedInWs = state.savedPages.filter((p) => p.workspaceId === ws.id);
    const savedPanel = document.createElement('section');
    savedPanel.className = 'panel';
    savedPanel.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">Saved Pages (${savedInWs.length})</h2>
        <button id="ws-add-page" class="btn-secondary-sm" type="button">+ Save Page Here</button>
      </div>
    `;
    savedPanel.querySelector('#ws-add-page').addEventListener('click', () => openPageModal(null, { workspaceId: ws.id }));
    const savedList = document.createElement('div');
    savedList.className = 'item-list';
    savedInWs.forEach((p) => savedList.appendChild(buildSavedPageRow(p)));
    if (savedInWs.length === 0) savedList.innerHTML = `<div class="item-sub">No saved pages in this workspace yet.</div>`;
    savedPanel.appendChild(savedList);
    root.appendChild(savedPanel);
    return;
  }

  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar';
  toolbar.innerHTML = `
    <div class="item-sub">Organize tabs, saved pages, and notes by context.</div>
    <button id="ws-new" class="btn-primary" type="button">+ New Workspace</button>
  `;
  toolbar.querySelector('#ws-new').addEventListener('click', () => openWorkspaceModal(null));
  root.appendChild(toolbar);

  const grid = document.createElement('div');
  grid.className = 'ws-grid';
  for (const ws of state.workspaces) {
    const savedCount = state.savedPages.filter((p) => p.workspaceId === ws.id).length;
    const openCount = state.openTabs.filter(
      (t) => (state.tabWorkspaceMap[t.id] || state.preferences.defaultWorkspaceId) === ws.id
    ).length;
    const card = document.createElement('div');
    card.className = 'ws-card';
    card.style.borderTopColor = ws.color || '#0066FF';
    card.innerHTML = `
      <div class="ws-card-head">
        <span class="ws-icon">${escapeHtml(ws.icon)}</span>
        <div class="ws-name">${escapeHtml(ws.name)}</div>
      </div>
      <div class="ws-desc">${escapeHtml(ws.description || 'No description')}</div>
      <div class="ws-counts">
        <span>${openCount} open tabs</span>
        <span>${savedCount} saved pages</span>
      </div>
    `;
    card.addEventListener('click', () => {
      state.selectedWorkspaceId = ws.id;
      render();
    });
    grid.appendChild(card);
  }
  root.appendChild(grid);
}

function renderArchive(root) {
  const panel = document.createElement('section');
  panel.className = 'panel';
  panel.innerHTML = `<div class="panel-header"><h2 class="panel-title">Archived Memory (${state.archiveEntries.length})</h2></div>`;
  const list = document.createElement('div');
  list.className = 'item-list';

  for (const entry of state.archiveEntries) {
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `
      <img class="item-favicon" src="${escapeHtml(entry.favicon || '../../icons/icon32.png')}" alt="" />
      <div class="item-main">
        <div class="item-title">${escapeHtml(entry.title)}</div>
        <div class="item-sub">${escapeHtml(entry.url)} · Archived ${formatDate(entry.archivedAt)}</div>
      </div>
      <div class="item-actions">
        <button class="btn-secondary-sm" data-act="restore" type="button">Restore</button>
        <button class="btn-danger" data-act="del" type="button">Delete</button>
      </div>
    `;
    const img = row.querySelector('img');
    img.onerror = () => { img.src = '../../icons/icon32.png'; };
    row.querySelector('.item-title').addEventListener('click', () => openUrlInTab(entry.url, true));
    row.querySelector('[data-act="restore"]').addEventListener('click', async () => {
      await restoreArchiveEntry(entry.id);
      await reloadData();
      render();
      showToast('Restored to Saved Pages.');
    });
    row.querySelector('[data-act="del"]').addEventListener('click', async () => {
      await deleteByKey(STORES.ARCHIVE_ENTRIES, entry.id);
      await reloadData();
      render();
      showToast('Removed from Archive.');
    });
    list.appendChild(row);
  }
  if (state.archiveEntries.length === 0) {
    list.innerHTML = `<div class="item-sub">Your archive is empty. Archived tabs and pages keep all their tags and notes.</div>`;
  }
  panel.appendChild(list);
  root.appendChild(panel);
}

function renderSearchResults(root) {
  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar';
  toolbar.innerHTML = `
    <div class="toolbar-group" style="flex:1">
      <input id="sr-q" class="input" style="min-width:260px;flex:1" type="text" placeholder="Try: Find the website where I learned about Blender animations last week" value="${escapeHtml(state.searchQuery)}" />
      <select id="sr-ws" class="select"><option value="">All Workspaces</option></select>
      <select id="sr-col" class="select"><option value="">All Collections</option></select>
      <input id="sr-from" class="input" type="date" value="${escapeHtml(state.searchDateFrom)}" title="From Date" />
      <input id="sr-to" class="input" type="date" value="${escapeHtml(state.searchDateTo)}" title="To Date" />
      <label style="font-size:12.5px;display:flex;align-items:center;gap:5px">
        <input id="sr-arc" type="checkbox" ${state.searchIncludeArchived ? 'checked' : ''} /> Include Archive
      </label>
    </div>
  `;
  const wsSel = toolbar.querySelector('#sr-ws');
  state.workspaces.forEach((w) => {
    const o = document.createElement('option');
    o.value = w.id;
    o.textContent = `${w.icon} ${w.name}`;
    wsSel.appendChild(o);
  });
  wsSel.value = state.searchWorkspaceId;

  const colSel = toolbar.querySelector('#sr-col');
  state.collections.forEach((c) => {
    const o = document.createElement('option');
    o.value = c.id;
    o.textContent = c.name;
    colSel.appendChild(o);
  });
  colSel.value = state.searchCollectionId;

  toolbar.querySelector('#sr-q').addEventListener('input', (e) => { state.searchQuery = e.target.value; renderSearchListOnly(); });
  wsSel.addEventListener('change', (e) => { state.searchWorkspaceId = e.target.value; renderSearchListOnly(); });
  colSel.addEventListener('change', (e) => { state.searchCollectionId = e.target.value; renderSearchListOnly(); });
  toolbar.querySelector('#sr-from').addEventListener('change', (e) => { state.searchDateFrom = e.target.value; renderSearchListOnly(); });
  toolbar.querySelector('#sr-to').addEventListener('change', (e) => { state.searchDateTo = e.target.value; renderSearchListOnly(); });
  toolbar.querySelector('#sr-arc').addEventListener('change', (e) => { state.searchIncludeArchived = e.target.checked; renderSearchListOnly(); });

  root.appendChild(toolbar);

  const resultsContainer = document.createElement('section');
  resultsContainer.className = 'panel';
  resultsContainer.id = 'search-results-panel';
  root.appendChild(resultsContainer);

  renderSearchListOnly();
}

function renderSearchListOnly() {
  const panel = $('search-results-panel');
  if (!panel) return;
  panel.innerHTML = '';

  const parsed = parseNaturalLanguageQuery(state.searchQuery);
  const allItems = [...state.savedPages, ...state.archiveEntries];
  const results = searchMemory(
    allItems,
    state.searchQuery,
    {
      workspaceId: state.searchWorkspaceId || null,
      collectionId: state.searchCollectionId || null,
      dateFrom: state.searchDateFrom || null,
      dateTo: state.searchDateTo || null,
      includeArchived: state.searchIncludeArchived,
    },
    wsMap()
  );

  const header = document.createElement('div');
  header.className = 'panel-header';
  const parsedBits = [];
  if (parsed.tokens.length) parsedBits.push(`Keywords: ${parsed.tokens.join(', ')}`);
  if (parsed.dateFrom) parsedBits.push(`Detected Date: ${formatDate(parsed.dateFrom)} – ${formatDate(parsed.dateTo)}`);
  header.innerHTML = `
    <h2 class="panel-title">${results.length} Result(s)</h2>
    <span class="item-sub">${escapeHtml(parsedBits.join(' · '))}</span>
  `;
  panel.appendChild(header);

  const list = document.createElement('div');
  list.className = 'item-list';
  for (const r of results) {
    const row = document.createElement('div');
    row.className = 'item-row';
    const ws = r.item.workspaceId ? wsMap()[r.item.workspaceId] : null;
    row.innerHTML = `
      <img class="item-favicon" src="${escapeHtml(r.item.favicon || '../../icons/icon32.png')}" alt="" />
      <div class="item-main">
        <div class="item-title">${escapeHtml(r.item.title)} ${r.isArchived ? '<span class="ws-chip">Archived</span>' : ''}</div>
        <div class="item-sub">${escapeHtml(r.item.url)} · Saved ${formatDate(r.item.savedAt)}${r.matchedFields.length ? ' · Matched: ' + r.matchedFields.join(', ') : ''}</div>
      </div>
      ${ws ? `<span class="ws-chip">${escapeHtml(ws.icon + ' ' + ws.name)}</span>` : ''}
    `;
    const img = row.querySelector('img');
    img.onerror = () => { img.src = '../../icons/icon32.png'; };
    row.querySelector('.item-title').addEventListener('click', async () => {
      if (!r.isArchived) await recordPageAccess(r.item.id);
      await openUrlInTab(r.item.url, true);
    });
    list.appendChild(row);
  }
  if (results.length === 0) {
    list.innerHTML = `<div class="item-sub">No matching pages found. Try broader keywords or adjust date/workspace filters.</div>`;
  }
  panel.appendChild(list);
}

function renderSettings(root) {
  const prefs = state.preferences;

  const gen = document.createElement('section');
  gen.className = 'panel';
  gen.innerHTML = `
    <h2 class="panel-title">General & Privacy</h2>
    <div class="setting-row">
      <div><strong>Default Workspace</strong><div class="item-sub">Used for one-click quick saves</div></div>
      <select id="set-def-ws" class="select"></select>
    </div>
    <div class="setting-row">
      <div><strong>Confirm Before Bulk Close</strong><div class="item-sub">Tabora never closes tabs automatically</div></div>
      <input id="set-confirm-close" type="checkbox" ${prefs.confirmBeforeBulkClose ? 'checked' : ''} />
    </div>
    <div class="setting-row">
      <div><strong>Local Suggested Categories</strong><div class="item-sub">Suggests workspace/tags locally on save (zero network transmission)</div></div>
      <input id="set-local-sug" type="checkbox" ${prefs.enableLocalSuggestions ? 'checked' : ''} />
    </div>
    <div class="setting-row">
      <div><strong>Optional Semantic AI Search</strong><div class="item-sub">Disabled by default. Only sends queries if you explicitly enable and configure an endpoint.</div></div>
      <input id="set-sem-search" type="checkbox" ${prefs.enableSemanticSearch ? 'checked' : ''} />
    </div>
  `;
  const wsSel = gen.querySelector('#set-def-ws');
  state.workspaces.forEach((w) => {
    const o = document.createElement('option');
    o.value = w.id;
    o.textContent = `${w.icon} ${w.name}`;
    wsSel.appendChild(o);
  });
  wsSel.value = prefs.defaultWorkspaceId;

  wsSel.addEventListener('change', async (e) => {
    await updatePreferences({ defaultWorkspaceId: e.target.value });
    await reloadData();
    showToast('Default workspace updated.');
  });
  gen.querySelector('#set-confirm-close').addEventListener('change', async (e) => {
    await updatePreferences({ confirmBeforeBulkClose: e.target.checked });
    await reloadData();
  });
  gen.querySelector('#set-local-sug').addEventListener('change', async (e) => {
    await updatePreferences({ enableLocalSuggestions: e.target.checked });
    await reloadData();
  });
  gen.querySelector('#set-sem-search').addEventListener('change', async (e) => {
    await updatePreferences({ enableSemanticSearch: e.target.checked });
    await reloadData();
  });
  root.appendChild(gen);

  // Backup & Export
  const backup = document.createElement('section');
  backup.className = 'panel';
  backup.innerHTML = `
    <h2 class="panel-title">Backup & Export</h2>
    <div class="setting-row">
      <div><strong>Export Full Backup (JSON)</strong><div class="item-sub">Includes workspaces, saved pages, collections, tags, notes, archive, and preferences.</div></div>
      <button id="btn-exp-json" class="btn-primary" type="button">Export JSON</button>
    </div>
    <div class="setting-row">
      <div><strong>Export Saved Pages & Archive (CSV)</strong><div class="item-sub">Spreadsheet-ready RFC-4180 CSV export.</div></div>
      <button id="btn-exp-csv" class="btn-secondary" type="button">Export CSV</button>
    </div>
    <div class="setting-row">
      <div><strong>Import Backup (JSON)</strong><div class="item-sub">Restore or merge from a Tabora JSON export file.</div></div>
      <div>
        <input id="inp-imp-json" type="file" accept=".json,application/json" class="hidden" />
        <button id="btn-imp-json" class="btn-secondary" type="button">Choose JSON File...</button>
      </div>
    </div>
  `;
  backup.querySelector('#btn-exp-json').addEventListener('click', async () => {
    const bundle = await exportAllData();
    const dateStr = new Date().toISOString().slice(0, 10);
    triggerFileDownload(`tabora-backup-${dateStr}.json`, JSON.stringify(bundle, null, 2), 'application/json');
    showToast('JSON backup downloaded.');
  });
  backup.querySelector('#btn-exp-csv').addEventListener('click', () => {
    const csv = buildSavedPagesCsv(state.savedPages, state.archiveEntries, wsMap());
    const dateStr = new Date().toISOString().slice(0, 10);
    triggerFileDownload(`tabora-pages-${dateStr}.csv`, csv, 'text/csv;charset=utf-8');
    showToast('CSV exported.');
  });
  const fileInp = backup.querySelector('#inp-imp-json');
  backup.querySelector('#btn-imp-json').addEventListener('click', () => fileInp.click());
  fileInp.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const check = validateImportBundle(parsed);
      if (!check.valid) return showToast(check.error || 'Invalid backup file.');
      const body = document.createElement('div');
      body.innerHTML = `
        <p>Found <strong>${check.bundle.data.workspaces.length}</strong> workspaces and <strong>${check.bundle.data.savedPages.length}</strong> saved pages.</p>
        <p class="item-sub">Choose whether to merge with existing data or replace all local data.</p>
      `;
      openModal('Import Tabora Backup', body, [
        { label: 'Cancel', className: 'btn-secondary', onClick: closeModal },
        {
          label: 'Merge',
          className: 'btn-secondary',
          onClick: async () => {
            await importAllData(check.bundle, 'merge');
            closeModal();
            await reloadData();
            render();
            showToast('Backup merged successfully.');
          },
        },
        {
          label: 'Replace All',
          className: 'btn-primary',
          onClick: async () => {
            await importAllData(check.bundle, 'replace');
            closeModal();
            await reloadData();
            render();
            showToast('Backup restored.');
          },
        },
      ]);
    } catch {
      showToast('Failed to parse JSON file.');
    }
    fileInp.value = '';
  });
  root.appendChild(backup);

  // Danger Zone
  const danger = document.createElement('section');
  danger.className = 'panel';
  danger.innerHTML = `
    <h2 class="panel-title" style="color:var(--danger)">Danger Zone</h2>
    <div class="setting-row">
      <div><strong>Delete All Local Data</strong><div class="item-sub">Permanently erases all saved pages, custom workspaces, collections, notes, and archive from IndexedDB.</div></div>
      <button id="btn-wipe-all" class="btn-danger" type="button">Delete All Data</button>
    </div>
  `;
  danger.querySelector('#btn-wipe-all').addEventListener('click', () => {
    const body = document.createElement('div');
    body.className = 'modal-body';
    body.innerHTML = `
      <p>This will permanently delete all local Tabora data. Type <strong>DELETE</strong> to confirm:</p>
      <input id="wipe-confirm-inp" class="input" type="text" placeholder="DELETE" />
    `;
    openModal('Confirm Complete Data Deletion', body, [
      { label: 'Cancel', className: 'btn-secondary', onClick: closeModal },
      {
        label: 'Erase Everything',
        className: 'btn-danger',
        onClick: async () => {
          const val = /** @type {HTMLInputElement} */ (body.querySelector('#wipe-confirm-inp')).value.trim();
          if (val !== 'DELETE') return showToast('Type DELETE to confirm.');
          await wipeAllData();
          closeModal();
          await reloadData();
          render();
          showToast('All local data deleted.');
        },
      },
    ]);
  });
  root.appendChild(danger);
}

function renderAppearance(root) {
  const prefs = state.preferences;
  const panel = document.createElement('section');
  panel.className = 'panel';
  panel.innerHTML = `
    <h2 class="panel-title">Theme & Layout</h2>
    <div class="setting-row">
      <div><strong>Color Theme</strong><div class="item-sub">Choose Light, Dark, Midnight, or follow System</div></div>
      <select id="app-theme" class="select">
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
        <option value="midnight">Midnight</option>
      </select>
    </div>
    <div class="setting-row">
      <div><strong>Accent Color</strong><div class="item-sub">Primary highlight color across Tabora</div></div>
      <input id="app-accent" class="input" type="color" value="${escapeHtml(prefs.accentColor || '#0066FF')}" />
    </div>
    <div class="setting-row">
      <div><strong>Interface Density</strong><div class="item-sub">Comfortable spacing or compact information density</div></div>
      <select id="app-density" class="select">
        <option value="comfortable">Comfortable</option>
        <option value="compact">Compact</option>
      </select>
    </div>
  `;
  panel.querySelector('#app-theme').value = prefs.theme;
  panel.querySelector('#app-density').value = prefs.density;

  panel.querySelector('#app-theme').addEventListener('change', async (e) => {
    await updatePreferences({ theme: e.target.value });
    await reloadData();
  });
  panel.querySelector('#app-accent').addEventListener('change', async (e) => {
    await updatePreferences({ accentColor: e.target.value });
    await reloadData();
  });
  panel.querySelector('#app-density').addEventListener('change', async (e) => {
    await updatePreferences({ density: e.target.value });
    await reloadData();
  });
  root.appendChild(panel);

  const widgets = document.createElement('section');
  widgets.className = 'panel';
  widgets.innerHTML = `
    <h2 class="panel-title">Dashboard Widgets</h2>
    <div class="setting-row"><span>Currently Open Tabs</span><input type="checkbox" data-k="showDashboardOpenTabs" ${prefs.showDashboardOpenTabs ? 'checked' : ''} /></div>
    <div class="setting-row"><span>Active Workspaces</span><input type="checkbox" data-k="showDashboardWorkspaces" ${prefs.showDashboardWorkspaces ? 'checked' : ''} /></div>
    <div class="setting-row"><span>Recently Saved Pages</span><input type="checkbox" data-k="showDashboardRecentSaved" ${prefs.showDashboardRecentSaved ? 'checked' : ''} /></div>
    <div class="setting-row"><span>Recently Accessed in Tabora</span><input type="checkbox" data-k="showDashboardRecentAccessed" ${prefs.showDashboardRecentAccessed ? 'checked' : ''} /></div>
    <div class="setting-row"><span>Recently Archived Items</span><input type="checkbox" data-k="showDashboardArchive" ${prefs.showDashboardArchive ? 'checked' : ''} /></div>
  `;
  widgets.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener('change', async (e) => {
      const k = e.target.getAttribute('data-k');
      await updatePreferences({ [k]: e.target.checked });
      await reloadData();
    });
  });
  root.appendChild(widgets);
}

function renderAbout(root) {
  const panel = document.createElement('section');
  panel.className = 'panel';
  panel.innerHTML = `
    <div style="display:flex;align-items:center;gap:14px">
      <img src="../../icons/icon128.png" alt="Tabora" style="width:56px;height:56px;border-radius:14px" />
      <div>
        <h2 style="font-size:20px">Tabora v1.0.0</h2>
        <p class="item-sub">Your browser remembers.</p>
      </div>
    </div>
    <p>Tabora is a privacy-first browser memory and workspace manager built with Chrome Manifest V3 and local IndexedDB persistence. Your tabs, saved pages, notes, and workspaces remain on your device.</p>
    <h3 style="margin-top:8px;font-size:15px">Keyboard Shortcuts</h3>
    <div class="item-list">
      <div class="item-row"><div class="item-main"><div class="item-title">Open Command Search (inside Tabora)</div></div><kbd>Ctrl+K / Cmd+K</kbd></div>
      <div class="item-row"><div class="item-main"><div class="item-title">Global Command Search</div></div><kbd>Alt+Shift+M</kbd></div>
      <div class="item-row"><div class="item-main"><div class="item-title">Quick-Save Active Tab</div></div><kbd>Alt+Shift+S</kbd></div>
    </div>
  `;
  root.appendChild(panel);
}

/* ---------------- Main Render Router ---------------- */
const SCREEN_META = {
  dashboard: ['Dashboard', 'Your browser memory at a glance'],
  tabs: ['All Tabs', 'Manage, group, and deduplicate open browser tabs'],
  saved: ['Saved Pages', 'Your structured page memory, tags, and collections'],
  workspaces: ['Workspaces', 'Organize open tabs, saved pages, and notes by context'],
  archive: ['Archive', 'Preserved tabs and pages you can restore anytime'],
  search: ['Search Results', 'Natural-language and filtered memory search'],
  settings: ['Settings', 'Preferences, privacy controls, and backup/export'],
  appearance: ['Appearance', 'Themes, accent colors, and dashboard widgets'],
  about: ['About Tabora', 'Your browser remembers.'],
};

function render() {
  const [title, sub] = SCREEN_META[state.screen] || ['Tabora', ''];
  $('screen-title').textContent = title;
  $('screen-subtitle').textContent = sub;

  const root = $('screen-content');
  root.innerHTML = '';

  if (state.screen === 'dashboard') renderDashboard(root);
  else if (state.screen === 'tabs') renderAllTabs(root);
  else if (state.screen === 'saved') renderSavedPages(root);
  else if (state.screen === 'workspaces') renderWorkspaces(root);
  else if (state.screen === 'archive') renderArchive(root);
  else if (state.screen === 'search') renderSearchResults(root);
  else if (state.screen === 'settings') renderSettings(root);
  else if (state.screen === 'appearance') renderAppearance(root);
  else if (state.screen === 'about') renderAbout(root);
}

/* ---------------- Command Search (Ctrl+K / Cmd+K) ---------------- */
function openCommandSearch() {
  $('cmd-modal').classList.remove('hidden');
  const inp = /** @type {HTMLInputElement} */ ($('cmd-input'));
  inp.value = '';
  inp.focus();
  updateCommandResults('');
}

function closeCommandSearch() {
  $('cmd-modal').classList.add('hidden');
}

function updateCommandResults(query) {
  const parsed = parseNaturalLanguageQuery(query);
  const infoEl = $('cmd-parsed-info');
  if (query.trim() && (parsed.dateFrom || parsed.inlineTag || parsed.inlineWorkspace)) {
    const parts = [];
    if (parsed.tokens.length) parts.push(`Keywords: "${parsed.tokens.join(' ')}"`);
    if (parsed.dateFrom) parts.push(`Timeframe: ${formatDate(parsed.dateFrom)} – ${formatDate(parsed.dateTo)}`);
    if (parsed.inlineTag) parts.push(`Tag: #${parsed.inlineTag}`);
    if (parsed.inlineWorkspace) parts.push(`Workspace: ${parsed.inlineWorkspace}`);
    infoEl.textContent = parts.join(' · ');
    infoEl.classList.remove('hidden');
  } else {
    infoEl.classList.add('hidden');
  }

  const items = [];
  const memResults = searchMemory([...state.savedPages, ...state.archiveEntries], query, { includeArchived: true }, wsMap()).slice(0, 8);
  for (const r of memResults) {
    items.push({
      type: r.isArchived ? 'Archived' : 'Saved Page',
      title: r.item.title,
      sub: r.item.url,
      favicon: r.item.favicon,
      action: async () => {
        if (!r.isArchived) await recordPageAccess(r.item.id);
        await openUrlInTab(r.item.url, true);
        closeCommandSearch();
      },
    });
  }

  const q = query.trim().toLowerCase();
  const tabMatches = state.openTabs
    .filter((t) => !q || (t.title || '').toLowerCase().includes(q) || (t.url || '').toLowerCase().includes(q))
    .slice(0, 5);
  for (const t of tabMatches) {
    items.push({
      type: 'Open Tab',
      title: t.title || t.url,
      sub: t.url || '',
      favicon: t.favIconUrl,
      action: async () => {
        await switchToTab(t.id, t.windowId);
        closeCommandSearch();
      },
    });
  }

  state.cmdItems = items;
  state.cmdSelectedIndex = 0;
  renderCommandList();
}

function renderCommandList() {
  const container = $('cmd-results');
  container.innerHTML = '';
  if (state.cmdItems.length === 0) {
    container.innerHTML = `<div class="item-sub" style="padding:12px">No matches found. Press Enter to open full Search Results.</div>`;
    return;
  }
  state.cmdItems.forEach((it, idx) => {
    const row = document.createElement('div');
    row.className = `cmd-item ${idx === state.cmdSelectedIndex ? 'selected' : ''}`;
    row.innerHTML = `
      <img class="item-favicon" src="${escapeHtml(it.favicon || '../../icons/icon32.png')}" alt="" />
      <div class="item-main">
        <div class="item-title">${escapeHtml(it.title)}</div>
        <div class="item-sub">${escapeHtml(it.sub)}</div>
      </div>
      <span class="ws-chip">${escapeHtml(it.type)}</span>
    `;
    const img = row.querySelector('img');
    img.onerror = () => { img.src = '../../icons/icon32.png'; };
    row.addEventListener('click', () => it.action());
    container.appendChild(row);
  });
}

/* ---------------- Event Listeners ---------------- */
document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => navigate(btn.getAttribute('data-screen')));
});

$('sidebar-cmd-btn').addEventListener('click', openCommandSearch);
$('btn-new-page-global').addEventListener('click', () => openPageModal(null));
$('modal-close').addEventListener('click', closeModal);
$('btn-refresh-tabs').addEventListener('click', async () => {
  await reloadData();
  render();
  showToast('Tabs synced.');
});

$('topbar-search-go').addEventListener('click', () => {
  state.searchQuery = /** @type {HTMLInputElement} */ ($('topbar-search-input')).value;
  navigate('search');
});
$('topbar-search-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    state.searchQuery = /** @type {HTMLInputElement} */ ($('topbar-search-input')).value;
    navigate('search');
  }
});

$('cmd-input').addEventListener('input', (e) => updateCommandResults(e.target.value));
$('cmd-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (state.cmdItems.length) {
      state.cmdSelectedIndex = (state.cmdSelectedIndex + 1) % state.cmdItems.length;
      renderCommandList();
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (state.cmdItems.length) {
      state.cmdSelectedIndex = (state.cmdSelectedIndex - 1 + state.cmdItems.length) % state.cmdItems.length;
      renderCommandList();
    }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (state.cmdItems[state.cmdSelectedIndex]) {
      state.cmdItems[state.cmdSelectedIndex].action();
    } else {
      state.searchQuery = /** @type {HTMLInputElement} */ ($('cmd-input')).value;
      closeCommandSearch();
      navigate('search');
    }
  } else if (e.key === 'Escape') {
    closeCommandSearch();
  }
});

$('cmd-modal').addEventListener('click', (e) => {
  if (e.target === $('cmd-modal')) closeCommandSearch();
});

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if ($('cmd-modal').classList.contains('hidden')) openCommandSearch();
    else closeCommandSearch();
  }
});

async function boot() {
  await reloadData();
  render();
  const params = new URLSearchParams(window.location.search);
  if (params.get('command') === 'search') {
    openCommandSearch();
  }
}

boot();
