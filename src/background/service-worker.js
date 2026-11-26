// @ts-check
import {
  ensureSeeded,
  savePageRecord,
  getPreferences,
} from '../db/indexeddb.js';
import { getActiveTab, extractTabDescription } from '../services/tabs.js';

chrome.runtime.onInstalled.addListener(async () => {
  await ensureSeeded();
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureSeeded();
});

/**
 * Opens or focuses the full Tabora app, optionally passing a hash/query action.
 * @param {string} [query]
 */
async function openTaboraApp(query = '') {
  const baseUrl = chrome.runtime.getURL('src/app/app.html');
  const targetUrl = query ? `${baseUrl}${query}` : baseUrl;

  const existing = await chrome.tabs.query({ url: `${baseUrl}*` });
  if (existing.length > 0 && typeof existing[0].id === 'number') {
    const tab = existing[0];
    await chrome.tabs.update(tab.id, { active: true, url: targetUrl });
    if (typeof tab.windowId === 'number') {
      await chrome.windows.update(tab.windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url: targetUrl, active: true });
}

chrome.commands.onCommand.addListener(async (command) => {
  await ensureSeeded();

  if (command === 'open-command-search') {
    await openTaboraApp('?command=search');
    return;
  }

  if (command === 'quick-save-tab') {
    const tab = await getActiveTab();
    if (!tab || !tab.url || tab.url.startsWith('chrome://')) return;
    const prefs = await getPreferences();
    let description = '';
    if (typeof tab.id === 'number') {
      description = await extractTabDescription(tab.id);
    }
    await savePageRecord({
      title: tab.title || tab.url,
      url: tab.url,
      favicon: tab.favIconUrl || '',
      description,
      workspaceId: prefs.defaultWorkspaceId || 'ws_personal',
      sourceTabId: tab.id ?? null,
    });

    await chrome.action.setBadgeText({ text: '✓' });
    await chrome.action.setBadgeBackgroundColor({ color: '#10B981' });
    setTimeout(() => {
      chrome.action.setBadgeText({ text: '' });
    }, 2000);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'OPEN_APP') {
    openTaboraApp(msg.query || '').then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});
