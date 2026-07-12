// Pure census-shaping helpers for the census window (step 1.4). PURE
// functions over census/set DATA — no grip, no react, no I/O — so they are
// node-testable (censusOps.test.ts). THE FENCE: nothing here computes
// artifact CONTENT; these shape presence/ordering/labels of what the census
// already reported (validity is read live from the per-kind art grips by
// the views, never computed here).

import { KINDS, type DesignSet, type Kind, type SetCensusEntry, type TreeRef } from '@wyredjs/artifacts';

/** One matrix cell: the kind (column) and whether the census reports the
 * artifact as present for the row's stem. Presence only — validity rides
 * the per-kind art grips. */
export interface MatrixCell {
  kind: Kind;
  present: boolean;
}

/** A stem row's cells in canonical KINDS order (the 11 columns). */
export function matrixCells(entry: SetCensusEntry): MatrixCell[] {
  return KINDS.map((kind) => ({ kind, present: entry.kinds.includes(kind) }));
}

/** Header counts: "N stems · M partial". A partial row is a stem missing at
 * least one contract kind (the honest partial rows, e.g. the L1-only
 * goldens stems). Counting presence is census-shaping, not derivation. */
export function censusCounts(sets: readonly SetCensusEntry[]): { stems: number; partial: number } {
  let partial = 0;
  for (const s of sets) if (s.kinds.length < KINDS.length) partial += 1;
  return { stems: sets.length, partial };
}

/** Display label for a tree: the URL (static) or the runtime name
 * (directory — the "local only" trees). */
export function treeLabel(ref: TreeRef): string {
  return ref.kind === 'static' ? ref.baseUrl : ref.name;
}

export type AddTreeResult = { ok: true; set: DesignSet } | { ok: false; error: string };

/** Add a static (URL) tree to the design set. Rejects empty input,
 * non-http(s) URLs, and exact duplicates — with the reason spelled out for
 * the picker's error line. Never mutates the input set. */
export function addStaticTree(set: DesignSet, rawUrl: string): AddTreeResult {
  const baseUrl = rawUrl.trim();
  if (baseUrl === '') {
    return { ok: false, error: 'enter a tree URL, e.g. http://localhost:8000' };
  }
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return { ok: false, error: `not a valid URL: "${baseUrl}" — try http://…` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: `only http(s) trees are supported, got "${parsed.protocol}"` };
  }
  if (set.trees.some((t) => t.kind === 'static' && t.baseUrl === baseUrl)) {
    return { ok: false, error: `already in the set: ${baseUrl}` };
  }
  return { ok: true, set: { ...set, trees: [...set.trees, { kind: 'static', baseUrl }] } };
}

/** A unique runtime name for a picked directory: the directory's own name,
 * suffixed " (2)", " (3)", … when the set already holds it. Names key the
 * runtime-only handle registry, so they must be unique per set. */
export function uniqueDirectoryTreeName(trees: readonly TreeRef[], rawName: string): string {
  const base = rawName.trim() === '' ? 'directory' : rawName.trim();
  const taken = new Set(
    trees.filter((t): t is Extract<TreeRef, { kind: 'directory' }> => t.kind === 'directory').map((t) => t.name),
  );
  if (!taken.has(base)) return base;
  for (let i = 2; ; i += 1) {
    const name = `${base} (${i})`;
    if (!taken.has(name)) return name;
  }
}

/** Add a directory tree under a set-unique name. The caller (the picker's
 * gesture handler) must register the picked HANDLE with the store tap under
 * the returned name — handles are runtime-only and never serialize. */
export function addDirectoryTree(set: DesignSet, rawName: string): { set: DesignSet; name: string } {
  const name = uniqueDirectoryTreeName(set.trees, rawName);
  return { name, set: { ...set, trees: [...set.trees, { kind: 'directory', name }] } };
}
