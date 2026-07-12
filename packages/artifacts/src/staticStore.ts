// StaticStore — ArtifactStore over any static file server; the zero-install
// dev path is `python3 -m http.server` over an emit `out/` tree
// (WyredUiDesign §3.1). Census discovery per GrythWyredUiDesignPlan O1:
//   1. `GET <baseUrl>/census.json` — a `{files: string[]}` manifest. This is
//      a wyred-ui serving CONVENTION, NOT a contract artifact (proposing an
//      emitted census artifact is a future contract proposal).
//   2. On 404 / parse failure: parse the autoindex HTML directory listing
//      (the `<a href="…">` shape python's http.server serves).
//   3. Else: throw a descriptive error with guidance.
//
// No timers here: polling/watch loops live in the tap layer (step 1.3, house
// rule "timers live in taps"), which re-calls census()/load() — with the
// cacheBust option for reload paths so stale HTTP caches never lie to it.

import type { Json, Kind } from './kinds';
import {
  artifactFilename,
  censusFromListing,
  type ArtifactSet,
  type ArtifactStore,
} from './store';

/** The census manifest file name (wyred-ui convention, not a contract kind). */
export const CENSUS_MANIFEST_NAME = 'census.json';

/** Minimal structural fetch — inject undici/node fetch in tests. */
export type FetchLike = (url: string) => Promise<FetchLikeResponse>;
export interface FetchLikeResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export interface StaticStoreOptions {
  /** Transport; defaults to `globalThis.fetch`. */
  fetch?: FetchLike;
  /**
   * When true, every request carries a unique cache-busting query param
   * (`wyred_bust=…`). Reload paths (manual reload / the tap's poll tick)
   * use this so re-census and re-load see current bytes, not HTTP cache.
   */
  cacheBust?: boolean;
}

const defaultFetch: FetchLike = (url) => {
  const f = globalThis.fetch;
  if (typeof f !== 'function') {
    return Promise.reject(
      new Error('StaticStore: no global fetch available — inject one via StaticStoreOptions.fetch'),
    );
  }
  return f(url);
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Parse the `census.json` manifest text; throws a descriptive error on any
 * shape mismatch (which census() treats as "fall back to autoindex"). */
export function parseCensusManifest(text: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`census.json is not valid JSON: ${errorMessage(err)}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('census.json must be an object of shape {"files": string[]}');
  }
  const files = (parsed as { files?: unknown }).files;
  if (!Array.isArray(files) || !files.every((f) => typeof f === 'string')) {
    throw new Error('census.json "files" must be an array of file-name strings');
  }
  return files as string[];
}

const ENTITIES: readonly (readonly [RegExp, string])[] = [
  [/&lt;/g, '<'],
  [/&gt;/g, '>'],
  [/&quot;/g, '"'],
  [/&#39;/g, "'"],
  [/&amp;/g, '&'], // last, so &amp;lt; does not double-decode
];

/**
 * Extract file names from an autoindex HTML directory listing (the
 * `python3 -m http.server` shape: `<li><a href="name">name</a></li>`).
 * Directory entries (`sub/`), parent links, absolute URLs and query/sort
 * links are skipped. Throws if the document does not look like a listing.
 */
export function parseAutoindexHtml(html: string): string[] {
  const names: string[] = [];
  const anchor = /<a\s[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  for (let m = anchor.exec(html); m !== null; m = anchor.exec(html)) {
    const raw = m[1] ?? m[2] ?? '';
    if (raw === '' || raw.startsWith('?') || raw.startsWith('#')) continue;
    let name = raw;
    for (const [re, ch] of ENTITIES) name = name.replace(re, ch);
    try {
      name = decodeURIComponent(name);
    } catch {
      // not percent-encoded after all — keep as-is
    }
    // Anything with a path separator is not a file in THIS directory:
    // subdirectories ('sub/'), parent links ('../'), absolute URLs.
    if (name.includes('/')) continue;
    names.push(name);
  }
  if (names.length === 0 && !/<ul[\s>]/i.test(html) && !/directory listing/i.test(html)) {
    throw new Error('response is not an autoindex directory listing (no <a href> file entries found)');
  }
  return names;
}

/** ArtifactStore over fetch(baseUrl) — static file servers, dev mode. */
export class StaticStore implements ArtifactStore {
  readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly cacheBust: boolean;
  private bustCounter = 0;

  constructor(baseUrl: string, options: StaticStoreOptions = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetchImpl = options.fetch ?? defaultFetch;
    this.cacheBust = options.cacheBust ?? false;
  }

  /** URL for a file name under the base ('' → the directory listing). */
  private url(name: string): string {
    const plain = `${this.baseUrl}/${name}`;
    if (!this.cacheBust) return plain;
    const sep = plain.includes('?') ? '&' : '?';
    const nonce = `${Date.now().toString(36)}-${(this.bustCounter++).toString(36)}`;
    return `${plain}${sep}wyred_bust=${nonce}`;
  }

  async census(): Promise<ArtifactSet[]> {
    // 1. The census.json manifest.
    const manifestUrl = this.url(CENSUS_MANIFEST_NAME);
    let manifestFailure: string;
    try {
      const res = await this.fetchImpl(manifestUrl);
      if (res.ok) {
        return censusFromListing(parseCensusManifest(await res.text()));
      }
      manifestFailure = `HTTP ${res.status}`;
    } catch (err) {
      manifestFailure = errorMessage(err);
    }

    // 2. Autoindex HTML fallback.
    const indexUrl = this.url('');
    try {
      const res = await this.fetchImpl(indexUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return censusFromListing(parseAutoindexHtml(await res.text()));
    } catch (err) {
      // 3. Descriptive error with guidance.
      throw new Error(
        `StaticStore census discovery failed for ${this.baseUrl}: ` +
          `${CENSUS_MANIFEST_NAME} manifest unavailable (${manifestFailure}); ` +
          `autoindex listing at ${indexUrl} unusable (${errorMessage(err)}). ` +
          `Serve a ${CENSUS_MANIFEST_NAME} of shape {"files": ["<stem>.<kind>.json", …]} ` +
          `or an autoindex directory listing (e.g. python3 -m http.server over the emit out/ tree).`,
      );
    }
  }

  async load(stem: string, kind: Kind): Promise<Json> {
    const text = await this.fetchText(stem, kind);
    try {
      return JSON.parse(text) as Json;
    } catch (err) {
      throw new Error(
        `StaticStore: ${artifactFilename(stem, kind)} is not valid JSON: ${errorMessage(err)}`,
      );
    }
  }

  raw(stem: string, kind: Kind): Promise<string> {
    return this.fetchText(stem, kind);
  }

  private async fetchText(stem: string, kind: Kind): Promise<string> {
    const name = artifactFilename(stem, kind);
    const url = this.url(name);
    const res = await this.fetchImpl(url);
    if (!res.ok) {
      throw new Error(`StaticStore: GET ${url} failed (HTTP ${res.status}) — artifact ${name} absent or unreadable`);
    }
    return res.text();
  }
}
