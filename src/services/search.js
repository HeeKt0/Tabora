// @ts-check

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of',
  'with', 'by', 'from', 'about', 'into', 'through', 'during', 'before', 'after',
  'find', 'search', 'show', 'get', 'open', 'where', 'when', 'what', 'which',
  'who', 'how', 'i', 'me', 'my', 'we', 'you', 'your', 'they', 'it', 'its',
  'is', 'was', 'were', 'are', 'be', 'been', 'have', 'had', 'has', 'do', 'did',
  'learned', 'read', 'saw', 'visited', 'saved', 'checked', 'looked', 'watched',
  'website', 'websites', 'site', 'sites', 'page', 'pages', 'article', 'articles',
  'link', 'links', 'tab', 'tabs', 'bookmark', 'bookmarks', 'thing', 'stuff',
  'that', 'this', 'those', 'these', 'there', 'here', 'some', 'any',
]);

/**
 * Parses a natural-language query into structured keywords, inline filters, and date bounds.
 * Example: "Find the website where I learned about Blender animations last week."
 * -> keywords: ["blender", "animations"], dateFrom: <7-14 days ago>, dateTo: <now>
 *
 * @param {string} rawQuery
 * @param {Date} [now]
 */
export function parseNaturalLanguageQuery(rawQuery, now = new Date()) {
  const original = (rawQuery || '').trim();
  let working = original.toLowerCase();

  /** @type {string | null} */
  let dateFrom = null;
  /** @type {string | null} */
  let dateTo = null;
  /** @type {string | null} */
  let inlineTag = null;
  /** @type {string | null} */
  let inlineWorkspace = null;

  // Extract #tag
  const tagMatch = working.match(/#([a-z0-9_-]+)/i);
  if (tagMatch) {
    inlineTag = tagMatch[1].toLowerCase();
    working = working.replace(tagMatch[0], ' ');
  }

  // Extract workspace:name
  const wsMatch = working.match(/workspace:([a-z0-9_-]+)/i);
  if (wsMatch) {
    inlineWorkspace = wsMatch[1].toLowerCase();
    working = working.replace(wsMatch[0], ' ');
  }

  const startOfDay = (d) => {
    const c = new Date(d);
    c.setHours(0, 0, 0, 0);
    return c;
  };
  const endOfDay = (d) => {
    const c = new Date(d);
    c.setHours(23, 59, 59, 999);
    return c;
  };

  // Temporal phrase extraction
  const temporalPatterns = [
    {
      regex: /\btoday\b/g,
      range: () => [startOfDay(now), endOfDay(now)],
    },
    {
      regex: /\byesterday\b/g,
      range: () => {
        const y = new Date(now);
        y.setDate(y.getDate() - 1);
        return [startOfDay(y), endOfDay(y)];
      },
    },
    {
      regex: /\b(this week|past 7 days|last 7 days)\b/g,
      range: () => {
        const d = new Date(now);
        d.setDate(d.getDate() - 7);
        return [startOfDay(d), endOfDay(now)];
      },
    },
    {
      regex: /\blast week\b/g,
      range: () => {
        const d = new Date(now);
        d.setDate(d.getDate() - 14);
        return [startOfDay(d), endOfDay(now)];
      },
    },
    {
      regex: /\b(last month|past 30 days|last 30 days|this month)\b/g,
      range: () => {
        const d = new Date(now);
        d.setDate(d.getDate() - 30);
        return [startOfDay(d), endOfDay(now)];
      },
    },
  ];

  for (const pat of temporalPatterns) {
    if (pat.regex.test(working)) {
      const [from, to] = pat.range();
      dateFrom = from.toISOString();
      dateTo = to.toISOString();
      working = working.replace(pat.regex, ' ');
      break;
    }
  }

  // Tokenize and remove punctuation & stop words
  const tokens = working
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  const phrase = tokens.join(' ');

  return {
    original,
    tokens,
    phrase,
    dateFrom,
    dateTo,
    inlineTag,
    inlineWorkspace,
  };
}

/**
 * Scores and filters saved pages & archive entries against a query and explicit filters.
 *
 * @param {Array<import('../types/models').SavedPage | import('../types/models').ArchiveEntry>} items
 * @param {string} rawQuery
 * @param {import('../types/models').SearchFilters} [filters]
 * @param {Record<string, import('../types/models').Workspace>} [workspacesById]
 * @param {Date} [now]
 * @returns {import('../types/models').SearchResult[]}
 */
export function searchMemory(items, rawQuery, filters = {}, workspacesById = {}, now = new Date()) {
  const parsed = parseNaturalLanguageQuery(rawQuery, now);

  const effectiveDateFrom = filters.dateFrom
    ? new Date(filters.dateFrom).getTime()
    : parsed.dateFrom
      ? new Date(parsed.dateFrom).getTime()
      : null;

  const effectiveDateTo = filters.dateTo
    ? new Date(new Date(filters.dateTo).setHours(23, 59, 59, 999)).getTime()
    : parsed.dateTo
      ? new Date(parsed.dateTo).getTime()
      : null;

  /** @type {import('../types/models').SearchResult[]} */
  const results = [];

  for (const item of items) {
    const isArchived = 'archivedAt' in item || Boolean(/** @type {any} */ (item).isArchived);
    if (!filters.includeArchived && isArchived) continue;

    // Workspace filter
    if (filters.workspaceId && item.workspaceId !== filters.workspaceId) continue;
    if (parsed.inlineWorkspace) {
      const ws = item.workspaceId ? workspacesById[item.workspaceId] : null;
      if (!ws || !ws.name.toLowerCase().includes(parsed.inlineWorkspace)) continue;
    }

    // Collection filter
    if (filters.collectionId) {
      const cols = item.collectionIds || [];
      if (!cols.includes(filters.collectionId)) continue;
    }

    // Tag filter
    const itemTags = (item.tags || []).map((t) => t.toLowerCase());
    if (filters.tag && !itemTags.includes(filters.tag.toLowerCase())) continue;
    if (parsed.inlineTag && !itemTags.includes(parsed.inlineTag)) continue;

    // Date filter (against savedAt)
    const savedMs = new Date(item.savedAt).getTime();
    if (effectiveDateFrom !== null && savedMs < effectiveDateFrom) continue;
    if (effectiveDateTo !== null && savedMs > effectiveDateTo) continue;

    // If no search tokens, match all filtered items sorted by recency
    if (parsed.tokens.length === 0) {
      results.push({
        item,
        score: 1 + Math.max(0, 1 - (now.getTime() - savedMs) / (1000 * 60 * 60 * 24 * 365)),
        matchedFields: [],
        isArchived,
      });
      continue;
    }

    const title = (item.title || '').toLowerCase();
    const url = (item.url || '').toLowerCase();
    const desc = (item.description || '').toLowerCase();
    const notes = (item.notes || '').toLowerCase();
    const tagsJoined = itemTags.join(' ');
    const wsName = item.workspaceId && workspacesById[item.workspaceId]
      ? workspacesById[item.workspaceId].name.toLowerCase()
      : '';

    let score = 0;
    let matchedTokenCount = 0;
    /** @type {Set<string>} */
    const matchedFields = new Set();

    for (const token of parsed.tokens) {
      let tokenMatched = false;
      if (title.includes(token)) {
        score += title.startsWith(token) ? 14 : 10;
        matchedFields.add('title');
        tokenMatched = true;
      }
      if (itemTags.some((t) => t === token || t.includes(token))) {
        score += 9;
        matchedFields.add('tags');
        tokenMatched = true;
      }
      if (notes.includes(token)) {
        score += 7;
        matchedFields.add('notes');
        tokenMatched = true;
      }
      if (desc.includes(token)) {
        score += 6;
        matchedFields.add('description');
        tokenMatched = true;
      }
      if (url.includes(token)) {
        score += 4;
        matchedFields.add('url');
        tokenMatched = true;
      }
      if (wsName.includes(token)) {
        score += 3;
        matchedFields.add('workspace');
        tokenMatched = true;
      }
      if (tokenMatched) matchedTokenCount++;
    }

    if (matchedTokenCount === 0) continue;

    // Bonus for matching all tokens or exact phrase
    if (matchedTokenCount === parsed.tokens.length) {
      score += 12;
    }
    if (parsed.phrase && (title.includes(parsed.phrase) || notes.includes(parsed.phrase) || desc.includes(parsed.phrase))) {
      score += 15;
    }

    // Subtle recency tie-breaker
    const ageDays = Math.max(0, (now.getTime() - savedMs) / (1000 * 60 * 60 * 24));
    score += Math.max(0, 2 - ageDays * 0.02);

    results.push({
      item,
      score,
      matchedFields: Array.from(matchedFields),
      isArchived,
    });
  }

  results.sort((a, b) => b.score - a.score);
  return results;
}
