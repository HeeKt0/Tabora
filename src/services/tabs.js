// @ts-check
import { normalizeUrl } from '../models/factories.js';

const hasChromeTabs = () =>
  typeof chrome !== 'undefined' && Boolean(chrome.tabs);

/**
 * Queries all open Chrome tabs across all windows.
 * @returns {Promise<chrome.tabs.Tab[]>}
 */
export async function getOpenTabs() {
  if (!hasChromeTabs()) return [];
  return chrome.tabs.query({});
}

/**
 * Gets the currently active tab in the focused window.
 * @returns {Promise<chrome.tabs.Tab | null>}
 */
export async function getActiveTab() {
  if (!hasChromeTabs()) return null;
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] || null;
}

/**
 * Focuses an open tab and its browser window.
 * @param {number} tabId
 * @param {number} [windowId]
 */
export async function switchToTab(tabId, windowId) {
  if (!hasChromeTabs()) return;
  await chrome.tabs.update(tabId, { active: true });
  if (typeof windowId === 'number' && chrome.windows) {
    await chrome.windows.update(windowId, { focused: true });
  }
}

/**
 * Closes explicit user-selected tabs. Never called automatically.
 * @param {number[]} tabIds
 */
export async function closeTabs(tabIds) {
  if (!hasChromeTabs() || !tabIds || tabIds.length === 0) return;
  await chrome.tabs.remove(tabIds);
}

/**
 * Opens a URL in a new tab (or switches to it if already open).
 * @param {string} url
 * @param {boolean} [switchIfOpen]
 */
export async function openUrlInTab(url, switchIfOpen = true) {
  if (!hasChromeTabs()) return null;
  if (switchIfOpen) {
    const norm = normalizeUrl(url);
    const open = await getOpenTabs();
    const match = open.find((t) => normalizeUrl(t.url || '') === norm);
    if (match && typeof match.id === 'number') {
      await switchToTab(match.id, match.windowId);
      return match;
    }
  }
  return chrome.tabs.create({ url, active: true });
}

/**
 * Attempts to extract meta description from a tab using activeTab/scripting permission.
 * Fails gracefully on restricted chrome:// or extension pages.
 * @param {number} tabId
 * @returns {Promise<string>}
 */
export async function extractTabDescription(tabId) {
  if (typeof chrome === 'undefined' || !chrome.scripting) return '';
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const meta =
          document.querySelector('meta[name="description"]') ||
          document.querySelector('meta[property="og:description"]');
        return meta ? meta.getAttribute('content') || '' : '';
      },
    });
    return (res && res[0] && typeof res[0].result === 'string') ? res[0].result.trim() : '';
  } catch {
    return '';
  }
}

/**
 * Detects duplicate open tabs by normalized URL.
 * Returns groups where count >= 2.
 * @param {Array<{ id?: number, title?: string, url?: string, active?: boolean, windowId?: number }>} tabs
 */
export function detectDuplicateTabs(tabs) {
  /** @type {Map<string, typeof tabs>} */
  const groups = new Map();
  for (const tab of tabs) {
    const url = tab.url || '';
    if (!url || url.startsWith('chrome://') || url.startsWith('edge://')) continue;
    const norm = normalizeUrl(url);
    if (!groups.has(norm)) groups.set(norm, []);
    groups.get(norm).push(tab);
  }
  return Array.from(groups.entries())
    .filter(([, list]) => list.length > 1)
    .map(([normalizedUrl, list]) => ({
      normalizedUrl,
      title: list[0].title || list[0].url || 'Untitled',
      tabs: list,
    }));
}

/**
 * Detects duplicate saved pages by normalized URL.
 * @param {import('../types/models').SavedPage[]} pages
 */
export function detectDuplicateSavedPages(pages) {
  /** @type {Map<string, import('../types/models').SavedPage[]>} */
  const groups = new Map();
  for (const page of pages) {
    const norm = page.normalizedUrl || normalizeUrl(page.url);
    if (!groups.has(norm)) groups.set(norm, []);
    groups.get(norm).push(page);
  }
  return Array.from(groups.entries())
    .filter(([, list]) => list.length > 1)
    .map(([normalizedUrl, list]) => ({
      normalizedUrl,
      title: list[0].title,
      pages: list,
    }));
}
