import { LiturgicalProper, PropersListItem } from './types';
import { SAMPLE_PROPERS, getSampleProperByDate, getSamplePropersList } from './sampleData';
import {
  cacheProper,
  getCachedProper,
  cachePropersList,
  getCachedPropersList,
  updateCacheMeta,
} from '../utils/cache';

// ── Configuration ────────────────────────────────────────────────────────────
// Set USE_SAMPLE_DATA to true to use the bundled sample data instead of GitHub.

const USE_SAMPLE_DATA = false;

const GITHUB_OWNER = 'Byzas19';
const GITHUB_REPO = 'LiturgicalPropers';
const GITHUB_BRANCH = 'master';

const RAW_BASE = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${GITHUB_BRANCH}/data`;

// ── GitHub index type ────────────────────────────────────────────────────────

interface GithubIndex {
  lastUpdated: string;
  sundays: Array<{ date: string; title: string }>;
}

// ── Fetchers ─────────────────────────────────────────────────────────────────
// Network first, with the on-device cache as the fallback. New Sundays and
// corrections in the repo reach the app on the next load or pull-to-refresh,
// and anything opened before still works offline.

/** Thrown when GitHub can't be reached and nothing is cached for the request. */
export class OfflineError extends Error {
  constructor(message = 'Unable to reach the server.') {
    super(message);
    this.name = 'OfflineError';
  }
}

/** Returns null when the file doesn't exist (404); throws on any other failure. */
async function githubFetch<T>(url: string): Promise<T | null> {
  const res = await fetch(url, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  return res.json() as Promise<T>;
}

export const fetchProperByDate = async (date: string): Promise<LiturgicalProper | null> => {
  if (USE_SAMPLE_DATA) {
    const sample = getSampleProperByDate(date);
    if (sample) await cacheProper(sample);
    return sample ?? null;
  }

  try {
    const proper = await githubFetch<LiturgicalProper>(`${RAW_BASE}/propers/${date}.json`);
    if (proper) {
      await cacheProper(proper);
      return proper;
    }
    // Not posted yet. Fall back to a saved copy if one somehow exists.
    return await getCachedProper(date);
  } catch (e) {
    console.warn(`fetchProperByDate(${date}) failed, using cache:`, e);
    const cached = await getCachedProper(date);
    if (cached) return cached;
    throw new OfflineError();
  }
};

export const fetchPropersList = async (): Promise<PropersListItem[]> => {
  if (USE_SAMPLE_DATA) {
    const list = getSamplePropersList();
    await cachePropersList(list);
    return list;
  }

  try {
    const index = await githubFetch<GithubIndex>(`${RAW_BASE}/index.json`);
    if (!index) throw new Error('index.json not found');
    const list: PropersListItem[] = index.sundays.map((s) => ({
      date: s.date,
      liturgicalTitle: s.title,
    }));
    await cachePropersList(list);
    await updateCacheMeta();
    return list;
  } catch (e) {
    console.warn('fetchPropersList() failed, using cache:', e);
    const cached = await getCachedPropersList();
    if (cached) return cached;
    throw new OfflineError();
  }
};

/** Downloads every Sunday for offline use, a few at a time. */
export const fetchAllPropers = async (concurrency = 6): Promise<LiturgicalProper[]> => {
  if (USE_SAMPLE_DATA) return SAMPLE_PROPERS;

  const list = await fetchPropersList();
  const results: LiturgicalProper[] = [];
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const { date } = list[next++];
      try {
        const proper = await fetchProperByDate(date);
        if (proper) results.push(proper);
      } catch {
        // Skip this Sunday; the rest still download.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return results;
};
