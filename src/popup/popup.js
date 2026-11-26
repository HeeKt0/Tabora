// @ts-check
import {
  ensureSeeded,
  getAll,
  STORES,
  savePageRecord,
  getPreferences,
  recordPageAccess,
} from '../db/indexeddb.js';
import { normalizeUrl } from '../models/factories.js';
import {
  getActiveTab,
  getOpenTabs,
  extractTabDescription,
  detectDuplicateTabs,
  openUrlInTab,
} from '../services/tabs.js';
import { searchMemory } from '../services/search.js';
import { suggestOrganizationLocally } from '../services/suggestions.js';

let activeTab = null;
let existingPage = null;
let workspaces = [];
let savedPages = [];
let preferences = null;
let localSuggestion = null;

const $ = (id) => document.getElementById(id);

async function init() {
  await ensureSeeded();
  const [wsList, pages, prefs, tab, allTabs] = await Promise.all([
    getAll(STORES.WORKSPACES),
    getAll(STORES.SAVED_PAGES),
    getPreferences(),
    getActiveTab(),
    getOpenTabs(),
  ]);

  workspaces = wsList.sort((a, b) => a.sortOrder - b.sortOrder);
  savedPages = pages;
  preferences = prefs;
  activeTab = tab;

  // Populate stats
  $('stat-tabs').textContent = String(allTabs.length);
  $('stat-saved').textContent = String(savedPages.length);
  const dups = detectDuplicateTabs(allTabs);
  if (dups.length > 0) {
    $('stat-dup-count').textContent = String(dups.length);
    $('stat-dups').classList.remove('hidden');
  }

  // Populate workspaces select
  const sel = /** @type {HTMLSelectElement} */ ($('select-workspace'));
  sel.innerHTML = '';
  for (const ws of workspaces) {
    const opt = document.createElement('option');
    opt.value = ws.id;
    opt.textContent = `${ws.icon} ${ws.name}`;
    sel.appendChild(opt);
  }
  sel.value = preferences.defaultWorkspaceId || 'ws_personal';

  // Populate current tab
  if (activeTab && activeTab.url) {
    const norm = normalizeUrl(activeTab.url);
    existingPage = savedPages.find((p) => p.normalizedUrl === norm) || null;

    const titleInput = /** @type {HTMLInputElement} */ ($('input-title'));
    const tagsInput = /** @type {HTMLInputElement} */ ($('input-tags'));
    const descInput = /** @type {HTMLTextAreaElement} */ ($('input-description'));
    const notesInput = /** @type {HTMLTextAreaElement} */ ($('input-notes'));
    const favImg = /** @type {HTMLImageElement} */ ($('tab-favicon'));

    favImg.src = activeTab.favIconUrl || '../../icons/icon32.png';
    favImg.onerror = () => { favImg.src = '../../icons/icon32.png'; };
    $('tab-url').textContent = activeTab.url;

    if (existingPage) {
      $('saved-badge').classList.remove('hidden');
      $('btn-save-page').textContent = 'Update Saved Page';
      titleInput.value = existingPage.title;
      sel.value = existingPage.workspaceId;
      tagsInput.value = (existingPage.tags || []).join(', ');
      descInput.value = existingPage.description || '';
      notesInput.value = existingPage.notes || '';
    } else {
      titleInput.value = activeTab.title || activeTab.url;
      if (typeof activeTab.id === 'number' && !activeTab.url.startsWith('chrome://')) {
        descInput.value = await extractTabDescription(activeTab.id);
      }
      if (preferences.enableLocalSuggestions) {
        localSuggestion = suggestOrganizationLocally(activeTab.url, activeTab.title || '');
        if (localSuggestion.workspaceId !== sel.value || localSuggestion.suggestedTags.length > 0) {
          $('suggestion-label').textContent = `${localSuggestion.workspaceLabel}${
            localSuggestion.suggestedTags.length ? ' · #' + localSuggestion.suggestedTags.join(' #') : ''
          }`;
          $('suggestion-bar').classList.remove('hidden');
        }
      }
    }
  } else {
    $('capture-card').classList.add('hidden');
  }

  renderRecentOrSearch('');
}

function renderRecentOrSearch(query) {
  const container = $('popup-results');
  container.innerHTML = '';
  const wsMap = Object.fromEntries(workspaces.map((w) => [w.id, w]));

  let list = [];
  if (query.trim()) {
    list = searchMemory(savedPages, query, {}, wsMap).slice(0, 6).map((r) => r.item);
  } else {
    list = [...savedPages]
      .sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime())
      .slice(0, 4);
  }

  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'result-sub';
    empty.style.padding = '8px';
    empty.textContent = query.trim() ? 'No matching saved pages.' : 'No saved pages yet.';
    container.appendChild(empty);
    return;
  }

  for (const p of list) {
    const row = document.createElement('div');
    row.className = 'result-item';
    const ws = wsMap[p.workspaceId];
    row.innerHTML = `
      <img src="${p.favicon || '../../icons/icon32.png'}" alt="" />
      <div class="result-info">
        <div class="result-title"></div>
        <div class="result-sub"></div>
      </div>
    `;
    const img = row.querySelector('img');
    img.onerror = () => { img.src = '../../icons/icon32.png'; };
    row.querySelector('.result-title').textContent = p.title;
    row.querySelector('.result-sub').textContent = `${ws ? ws.icon + ' ' + ws.name : ''} · ${p.url}`;
    row.addEventListener('click', async () => {
      await recordPageAccess(p.id);
      await openUrlInTab(p.url, true);
      window.close();
    });
    container.appendChild(row);
  }
}

$('btn-apply-suggestion').addEventListener('click', () => {
  if (!localSuggestion) return;
  /** @type {HTMLSelectElement} */ ($('select-workspace')).value = localSuggestion.workspaceId;
  const tagsEl = /** @type {HTMLInputElement} */ ($('input-tags'));
  const current = tagsEl.value.split(',').map((t) => t.trim()).filter(Boolean);
  const merged = Array.from(new Set([...current, ...localSuggestion.suggestedTags]));
  tagsEl.value = merged.join(', ');
  $('suggestion-bar').classList.add('hidden');
});

$('btn-save-page').addEventListener('click', async () => {
  if (!activeTab || !activeTab.url) return;
  const title = /** @type {HTMLInputElement} */ ($('input-title')).value.trim() || activeTab.title || activeTab.url;
  const workspaceId = /** @type {HTMLSelectElement} */ ($('select-workspace')).value;
  const tagsRaw = /** @type {HTMLInputElement} */ ($('input-tags')).value;
  const tags = tagsRaw.split(',').map((t) => t.trim()).filter(Boolean);
  const description = /** @type {HTMLTextAreaElement} */ ($('input-description')).value.trim();
  const notes = /** @type {HTMLTextAreaElement} */ ($('input-notes')).value.trim();

  const saved = await savePageRecord({
    id: existingPage ? existingPage.id : undefined,
    title,
    url: activeTab.url,
    favicon: activeTab.favIconUrl || '',
    description,
    workspaceId,
    tags,
    notes,
    savedAt: existingPage ? existingPage.savedAt : undefined,
    sourceTabId: activeTab.id ?? null,
  });

  existingPage = saved;
  savedPages = await getAll(STORES.SAVED_PAGES);
  $('stat-saved').textContent = String(savedPages.length);
  $('saved-badge').classList.remove('hidden');
  $('btn-save-page').textContent = 'Update Saved Page';

  const fb = $('save-feedback');
  fb.textContent = 'Saved to Tabora memory!';
  fb.classList.remove('hidden');
  setTimeout(() => fb.classList.add('hidden'), 2000);
  renderRecentOrSearch(/** @type {HTMLInputElement} */ ($('popup-search')).value);
});

$('popup-search').addEventListener('input', (e) => {
  renderRecentOrSearch(/** @type {HTMLInputElement} */ (e.target).value);
});

$('btn-open-app').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'OPEN_APP', query: '' });
  window.close();
});

$('btn-cmd-search').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'OPEN_APP', query: '?command=search' });
  window.close();
});

init();
