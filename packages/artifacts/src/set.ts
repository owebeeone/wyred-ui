// The design-set model (GrythWyredUiDesignPlan §3.2): the workspace unit is
// a named grouping of artifact TREES (DUT board + test-harness board, …),
// one ArtifactStore per tree. Stems address boards WITHIN the set — the
// entity-URI shape carries no tree segment — so stems must resolve
// set-wide: a stem appearing in more than one tree is a loud census error
// (collision), never a silent pick. A single-tree set is the degenerate
// case with zero overhead.

import { KINDS, type Kind } from './kinds';
import type { ArtifactSet } from './store';

/** One artifact tree in a design set. Directory HANDLES are runtime-only
 * tap state (they don't serialize) — the ref carries only the name; only
 * all-static sets are shareable/roamable. */
export type TreeRef =
  | { kind: 'static'; baseUrl: string }
  | { kind: 'directory'; name: string };

/** The design set — the `Wyred.Set` atom's value shape (environ scope now,
 * doc-promotable; minted in step 1.3, not here — this package is grip-free). */
export interface DesignSet {
  name?: string;
  trees: TreeRef[];
}

/** One tree's census, tagged with its TreeRef (input to unionCensus). */
export interface TreeCensus {
  tree: TreeRef;
  sets: ArtifactSet[];
}

/** An ArtifactSet resolved set-wide: `treeIndex` is the position (in the
 * DesignSet's `trees` / unionCensus's input) of the ONE tree owning the stem. */
export interface SetCensusEntry extends ArtifactSet {
  treeIndex: number;
}

export interface SetCensus {
  sets: SetCensusEntry[];
  /** Stems present in MORE than one tree — loud error data for the census
   * view; these stems are excluded from `sets` entirely (no silent pick). */
  collisions: string[];
}

/**
 * Union the per-tree censuses into the set-wide census. Stems resolve
 * set-wide: a stem found in exactly one tree gets that tree's index; a stem
 * found in >1 tree lands in `collisions` and is excluded from `sets`.
 * Duplicate entries for one stem WITHIN a single tree merge (kinds/extras
 * union). Output is deterministic: sets and collisions sorted by stem,
 * kinds in KINDS order, extras sorted.
 */
export function unionCensus(perTreeCensus: TreeCensus[]): SetCensus {
  const byStem = new Map<
    string,
    { treeIndexes: Set<number>; kinds: Set<Kind>; extras: Set<string> }
  >();

  perTreeCensus.forEach((tc, treeIndex) => {
    for (const set of tc.sets) {
      let e = byStem.get(set.stem);
      if (!e) {
        e = { treeIndexes: new Set(), kinds: new Set(), extras: new Set() };
        byStem.set(set.stem, e);
      }
      e.treeIndexes.add(treeIndex);
      for (const k of set.kinds) e.kinds.add(k);
      for (const x of set.extras) e.extras.add(x);
    }
  });

  const sets: SetCensusEntry[] = [];
  const collisions: string[] = [];
  for (const [stem, e] of [...byStem.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (e.treeIndexes.size > 1) {
      collisions.push(stem);
      continue;
    }
    const [treeIndex] = e.treeIndexes;
    sets.push({
      stem,
      treeIndex: treeIndex!,
      kinds: KINDS.filter((k) => e.kinds.has(k)),
      extras: [...e.extras].sort(),
    });
  }
  return { sets, collisions };
}
