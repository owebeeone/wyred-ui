// The ArtifactStore seam — VERBATIM from WyredUiDesign.md §3.1, the one
// abstraction that matters: census / load / raw / optional watch. One
// store instance per tree in a design set (GrythWyredUiDesignPlan §3.2);
// everything above the store is provider-agnostic (grips, from step 1.3).
//
// This module also owns the census logic as PURE functions over a
// file-name listing, so every store implementation (StaticStore here,
// DirectoryStore in 1.3, the glade-backed store in Phase 5) shares one
// parser instead of three.

import { KINDS, isKind, type Json, type Kind } from './kinds';

/** One stem's presence in a tree: which kinds were actually emitted, plus
 * non-artifact sibling files (`.cir`, `.net`, `.png`, `.step`, …) that
 * share the stem prefix. Absence of a kind is data, never defaulted. */
export interface ArtifactSet {
  stem: string;
  kinds: Kind[];
  extras: string[];
}

/** Change notification delivered through `ArtifactStore.watch`. */
export type Change =
  /** The stem/kind population changed (files appeared or disappeared) —
   * consumers should re-census. */
  | { type: 'census' }
  /** One artifact's bytes changed in place. */
  | { type: 'artifact'; stem: string; kind: Kind };

/** The store seam (WyredUiDesign §3.1, verbatim). */
export interface ArtifactStore {
  census(): Promise<ArtifactSet[]>; // stems × kinds actually present
  load(stem: string, kind: Kind): Promise<Json>; // raw parsed file
  raw(stem: string, kind: Kind): Promise<string>; // exact bytes (hex/raw view)
  watch?(cb: (change: Change) => void): () => void; // optional live reload
}

/** A parsed artifact file name. */
export interface ParsedArtifactFilename {
  stem: string;
  kind: Kind;
}

/** The emitted file name for a stem/kind pair: `<stem>.<kind>.json`. */
export function artifactFilename(stem: string, kind: Kind): string {
  return `${stem}.${kind}.json`;
}

/**
 * Parse an artifact file name — from the RIGHT: the last two dot-segments
 * must be a contract kind and `json`; everything before them is the stem
 * (stems may themselves contain dots). Only kinds in {@link KINDS} count:
 * `foo.notes.json` is NOT an artifact. Returns null for non-artifact names.
 */
export function parseArtifactFilename(name: string): ParsedArtifactFilename | null {
  const segments = name.split('.');
  if (segments.length < 3) return null; // need at least <stem>.<kind>.json
  if (segments[segments.length - 1] !== 'json') return null;
  const kind = segments[segments.length - 2];
  if (!isKind(kind)) return null;
  const stem = segments.slice(0, -2).join('.');
  if (stem === '') return null;
  return { stem, kind };
}

/**
 * The census as a pure function over a file-name listing (no I/O — stores
 * feed it whatever their transport lists: manifest entries, autoindex
 * anchors, directory handles).
 *
 * - `<stem>.<kind>.json` files populate that stem's `kinds`.
 * - Every other file that shares a known stem prefix (`<stem>.…`) is
 *   recorded in that stem's `extras` — the non-JSON siblings (`.cir`,
 *   `.net`, `.png`, `.step`, …). Where stems nest (`a` and `a.b`), the
 *   longest matching stem wins.
 * - Files matching neither are ignored.
 *
 * Output is deterministic: sets sorted by stem, kinds in {@link KINDS}
 * order, extras sorted.
 */
export function censusFromListing(names: Iterable<string>): ArtifactSet[] {
  const byStem = new Map<string, { kinds: Set<Kind>; extras: Set<string> }>();
  const entry = (stem: string) => {
    let e = byStem.get(stem);
    if (!e) {
      e = { kinds: new Set<Kind>(), extras: new Set<string>() };
      byStem.set(stem, e);
    }
    return e;
  };

  // Pass 1: artifact files establish the stems.
  const nonArtifacts: string[] = [];
  for (const name of names) {
    const parsed = parseArtifactFilename(name);
    if (parsed) entry(parsed.stem).kinds.add(parsed.kind);
    else nonArtifacts.push(name);
  }

  // Pass 2: attribute non-artifact siblings to the longest matching stem.
  for (const name of nonArtifacts) {
    let best: string | null = null;
    for (const stem of byStem.keys()) {
      if (name.startsWith(stem + '.') && (best === null || stem.length > best.length)) {
        best = stem;
      }
    }
    if (best !== null) entry(best).extras.add(name);
    // else: not part of any stem — ignored.
  }

  return [...byStem.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([stem, e]) => ({
      stem,
      kinds: KINDS.filter((k) => e.kinds.has(k)),
      extras: [...e.extras].sort(),
    }));
}
