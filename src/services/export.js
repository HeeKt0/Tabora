// @ts-check

/**
 * Escapes a single CSV field according to RFC 4180.
 * @param {unknown} value
 * @returns {string}
 */
export function csvEscape(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates an RFC-4180 CSV string for saved pages and archive entries.
 * @param {import('../types/models').SavedPage[]} pages
 * @param {import('../types/models').ArchiveEntry[]} archiveEntries
 * @param {Record<string, import('../types/models').Workspace>} workspacesById
 * @returns {string}
 */
export function buildSavedPagesCsv(pages, archiveEntries = [], workspacesById = {}) {
  const headers = [
    'Status',
    'Title',
    'URL',
    'Workspace',
    'Tags',
    'Description',
    'Notes',
    'Saved At',
    'Last Accessed At',
    'Archived At',
  ];

  const rows = [headers.map(csvEscape).join(',')];

  for (const p of pages) {
    const wsName = workspacesById[p.workspaceId]?.name || p.workspaceId || '';
    rows.push(
      [
        'Saved',
        p.title,
        p.url,
        wsName,
        (p.tags || []).join('; '),
        p.description || '',
        p.notes || '',
        p.savedAt,
        p.lastAccessedAt || '',
        '',
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  for (const a of archiveEntries) {
    const wsName = (a.workspaceId && workspacesById[a.workspaceId]?.name) || a.workspaceId || '';
    rows.push(
      [
        'Archived',
        a.title,
        a.url,
        wsName,
        (a.tags || []).join('; '),
        a.description || '',
        a.notes || '',
        a.savedAt,
        '',
        a.archivedAt,
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  return rows.join('\r\n');
}

/**
 * Validates a parsed JSON import bundle.
 * @param {unknown} raw
 * @returns {{ valid: boolean, error?: string, bundle?: import('../types/models').ExportBundle }}
 */
export function validateImportBundle(raw) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Invalid JSON object.' };
  }
  const obj = /** @type {any} */ (raw);
  if (obj.app !== 'Tabora' || !obj.data || typeof obj.data !== 'object') {
    return { valid: false, error: 'File does not appear to be a valid Tabora export.' };
  }
  const requiredArrays = ['workspaces', 'savedPages'];
  for (const key of requiredArrays) {
    if (!Array.isArray(obj.data[key])) {
      return { valid: false, error: `Missing or invalid "${key}" array in backup.` };
    }
  }
  return { valid: true, bundle: obj };
}

/**
 * Triggers a browser file download in popup/app pages.
 * @param {string} filename
 * @param {string} content
 * @param {string} mimeType
 */
export function triggerFileDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
