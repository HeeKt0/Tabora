import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  normalizeUrl,
  getDefaultWorkspaces,
  getDefaultPreferences,
  createSavedPage,
  createWorkspace,
  createCollection,
  createTag,
  createNote,
  createTabSnapshot,
  createArchiveEntry,
} from '../src/models/factories.js';
import { parseNaturalLanguageQuery, searchMemory } from '../src/services/search.js';
import { detectDuplicateTabs, detectDuplicateSavedPages } from '../src/services/tabs.js';
import { suggestOrganizationLocally } from '../src/services/suggestions.js';
import { buildSavedPagesCsv, validateImportBundle } from '../src/services/export.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('manifest.json is valid MV3 with minimal permissions', () => {
  const raw = fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(raw);
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'Tabora');
  assert.deepEqual(manifest.permissions, ['tabs', 'activeTab', 'scripting', 'storage']);
  assert.ok(manifest.commands['open-command-search']);
  assert.ok(manifest.commands['quick-save-tab']);
});

test('URL normalization strips tracking params, hash, and trailing slash', () => {
  const a = normalizeUrl('https://Example.com/docs/blender/?utm_source=twitter&fbclid=123#section');
  const b = normalizeUrl('https://example.com/docs/blender');
  assert.equal(a, b);
  assert.equal(a, 'https://example.com/docs/blender');
});

test('All 8 data model factories & defaults produce valid typed objects', () => {
  const workspaces = getDefaultWorkspaces();
  assert.equal(workspaces.length, 5);
  assert.deepEqual(
    workspaces.map((w) => w.name),
    ['Personal', 'Research', 'Development', 'Learning', 'Shopping']
  );

  const prefs = getDefaultPreferences();
  assert.equal(prefs.enableSemanticSearch, false);
  assert.equal(prefs.confirmBeforeBulkClose, true);

  const ws = createWorkspace({ name: '3D Art', icon: '🎨', color: '#8B5CF6' });
  const col = createCollection({ name: 'Blender Study', workspaceId: ws.id });
  const tag = createTag({ name: 'Blender' });
  const note = createNote({ title: 'Rigging tips', content: 'Use IK constraints', workspaceId: ws.id });
  const snap = createTabSnapshot({ title: 'Blender Docs', url: 'https://docs.blender.org/' });
  const page = createSavedPage({
    title: 'Blender Animation Basics',
    url: 'https://docs.blender.org/manual/en/latest/animation/',
    workspaceId: ws.id,
    collectionIds: [col.id],
    tags: ['Blender', 'animation'],
    notes: 'Great keyframe tutorial',
  });
  const arc = createArchiveEntry(page, 'page');

  assert.equal(tag.name, 'blender');
  assert.equal(note.workspaceId, ws.id);
  assert.equal(snap.normalizedUrl, 'https://docs.blender.org/');
  assert.equal(page.tags.length, 2);
  assert.equal(arc.originalId, page.id);
});

test('Natural-language query parser extracts keywords and timeframe', () => {
  const now = new Date('2026-11-26T12:00:00Z');
  const parsed = parseNaturalLanguageQuery(
    'Find the website where I learned about Blender animations last week.',
    now
  );
  assert.ok(parsed.tokens.includes('blender'));
  assert.ok(parsed.tokens.includes('animations'));
  assert.ok(!parsed.tokens.includes('website'));
  assert.ok(parsed.dateFrom);
  assert.ok(parsed.dateTo);
});

test('Ranked memory search finds relevant pages with NL query and filters', () => {
  const now = new Date('2026-11-26T12:00:00Z');
  const lastWeek = new Date('2026-11-20T10:00:00Z').toISOString();
  const oldDate = new Date('2026-01-05T10:00:00Z').toISOString();

  const pages = [
    createSavedPage({
      title: 'Blender 4.2 Animation & Keyframes Guide',
      url: 'https://blender.org/tutorials/animation',
      tags: ['blender', '3d'],
      notes: 'Learned about graph editor and animations',
      workspaceId: 'ws_learning',
      savedAt: lastWeek,
    }),
    createSavedPage({
      title: 'Old Blender 2.8 Notes',
      url: 'https://example.com/old-blender',
      workspaceId: 'ws_learning',
      savedAt: oldDate,
    }),
    createSavedPage({
      title: 'React Hooks Reference',
      url: 'https://react.dev/reference/react',
      workspaceId: 'ws_development',
      savedAt: lastWeek,
    }),
  ];

  const wsById = Object.fromEntries(getDefaultWorkspaces().map((w) => [w.id, w]));
  const results = searchMemory(
    pages,
    'Find the website where I learned about Blender animations last week.',
    {},
    wsById,
    now
  );

  assert.equal(results.length, 1);
  assert.equal(results[0].item.title, 'Blender 4.2 Animation & Keyframes Guide');
  assert.ok(results[0].matchedFields.includes('title'));
});

test('Duplicate detection finds normalized duplicate tabs and saved pages', () => {
  const dupTabs = detectDuplicateTabs([
    { id: 1, title: 'GitHub', url: 'https://github.com/openai' },
    { id: 2, title: 'GitHub', url: 'https://github.com/openai/?utm_source=x' },
    { id: 3, title: 'MDN', url: 'https://developer.mozilla.org/' },
  ]);
  assert.equal(dupTabs.length, 1);
  assert.equal(dupTabs[0].tabs.length, 2);

  const dupPages = detectDuplicateSavedPages([
    createSavedPage({ title: 'A', url: 'https://news.ycombinator.com/' }),
    createSavedPage({ title: 'A copy', url: 'https://news.ycombinator.com' }),
  ]);
  assert.equal(dupPages.length, 1);
});

test('Local suggestion service classifies domains without network', () => {
  const dev = suggestOrganizationLocally('https://github.com/vercel/next.js', 'Next.js');
  assert.equal(dev.workspaceId, 'ws_development');

  const learn = suggestOrganizationLocally('https://www.coursera.org/learn/ml', 'Machine Learning');
  assert.equal(learn.workspaceId, 'ws_learning');
});

test('CSV export & JSON import validation work properly', () => {
  const wsById = Object.fromEntries(getDefaultWorkspaces().map((w) => [w.id, w]));
  const pages = [
    createSavedPage({
      title: 'Test, "Quoted" Page',
      url: 'https://example.com',
      workspaceId: 'ws_research',
      tags: ['tag1', 'tag2'],
      notes: 'Line 1\nLine 2',
    }),
  ];
  const csv = buildSavedPagesCsv(pages, [], wsById);
  assert.ok(csv.includes('"Test, ""Quoted"" Page"'));
  assert.ok(csv.includes('Research'));

  const valid = validateImportBundle({
    app: 'Tabora',
    version: '1.0.0',
    exportedAt: new Date().toISOString(),
    data: { workspaces: [], savedPages: [] },
  });
  assert.equal(valid.valid, true);

  const invalid = validateImportBundle({ foo: 'bar' });
  assert.equal(invalid.valid, false);
});
