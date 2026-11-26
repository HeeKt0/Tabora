// @ts-check
import { getDomain } from '../models/factories.js';

/**
 * 100% local heuristic suggestions for workspace & tags.
 * Never transmits any browsing data; only runs when user opts in.
 *
 * @param {string} url
 * @param {string} title
 * @returns {{ workspaceId: string, workspaceLabel: string, suggestedTags: string[] }}
 */
export function suggestOrganizationLocally(url, title = '') {
  const domain = getDomain(url).toLowerCase();
  const text = `${domain} ${title}`.toLowerCase();

  if (
    domain.includes('github.com') ||
    domain.includes('gitlab.com') ||
    domain.includes('stackoverflow.com') ||
    domain.includes('developer.mozilla.org') ||
    domain.includes('npmjs.com') ||
    domain.includes('localhost') ||
    /\b(api|docs|sdk|typescript|javascript|python|rust|react|docker)\b/.test(text)
  ) {
    return {
      workspaceId: 'ws_development',
      workspaceLabel: 'Development',
      suggestedTags: ['dev', domain.split('.')[0]].filter(Boolean),
    };
  }

  if (
    domain.includes('coursera.org') ||
    domain.includes('udemy.com') ||
    domain.includes('khanacademy.org') ||
    domain.includes('edx.org') ||
    domain.includes('blender.org') ||
    /\b(tutorial|course|learn|lesson|guide|how to|blender|animation)\b/.test(text)
  ) {
    return {
      workspaceId: 'ws_learning',
      workspaceLabel: 'Learning',
      suggestedTags: ['learning', 'tutorial'],
    };
  }

  if (
    domain.includes('arxiv.org') ||
    domain.includes('scholar.google') ||
    domain.includes('wikipedia.org') ||
    domain.includes('pubmed') ||
    domain.includes('nature.com') ||
    /\b(paper|study|research|analysis|benchmark|journal)\b/.test(text)
  ) {
    return {
      workspaceId: 'ws_research',
      workspaceLabel: 'Research',
      suggestedTags: ['research', 'reference'],
    };
  }

  if (
    domain.includes('amazon.') ||
    domain.includes('ebay.') ||
    domain.includes('bestbuy.') ||
    domain.includes('target.') ||
    domain.includes('etsy.') ||
    /\b(buy|price|review|cart|checkout|deal)\b/.test(text)
  ) {
    return {
      workspaceId: 'ws_shopping',
      workspaceLabel: 'Shopping',
      suggestedTags: ['shopping'],
    };
  }

  return {
    workspaceId: 'ws_personal',
    workspaceLabel: 'Personal',
    suggestedTags: [],
  };
}
