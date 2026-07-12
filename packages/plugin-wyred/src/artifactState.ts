// Value shapes for the wyred data-layer grips (GrythWyredUiDesignPlan §3.2,
// step 1.3). Types only — the WyredStoreTap (./storeTap) produces them, the
// views (step 1.4+) render them. THE FENCE: every field here is either the
// emitted bytes (raw), their JSON.parse (json), or the validator's verdict
// over them (errors) — never a derivation. Absence is a real rendered state
// ('absent'), never a fabricated default.
//
// No TypeScript enums (house rule): const arrays + literal types.

import type { Json, SetCensusEntry, ValidationError } from '@wyredjs/artifacts';

/** Lifecycle of one artifact (stem × kind) as seen by a destination. */
export const ARTIFACT_STATUSES = ['absent', 'loading', 'ok', 'invalid'] as const;
export type ArtifactStatus = (typeof ARTIFACT_STATUSES)[number];

/**
 * The per-kind artifact value (`Wyred.Art.<kind>`, resolved per destination
 * via `Wyred.Dest.Stem`).
 * - 'absent'  — the tree never emitted this kind for the stem (rendered
 *               loudly, never defaulted). A failed fetch of a censused file
 *               is also 'absent' — no bytes, no content — with the failure
 *               carried in `errors` so views can say WHY.
 * - 'loading' — bytes are in flight.
 * - 'ok'      — bytes parsed and passed schema validation (the ONE permitted
 *               computation): `json` + `raw` are set.
 * - 'invalid' — bytes arrived but failed JSON.parse or schema validation:
 *               `errors` says why, `raw` (and `json` when it parsed) let the
 *               raw view show exactly what was emitted.
 */
export interface ArtifactState {
  status: ArtifactStatus;
  json?: Json;
  errors?: ValidationError[];
  raw?: string;
}

/** `Wyred.Art.Raw` — exact bytes for the raw/hex view and the SCHEMA_INVALID
 * fallback, resolved per destination via `Wyred.Dest.Stem` + `Wyred.Dest.Kind`.
 * Carries the validator's `errors` too, so the raw view needs no second
 * subscription on the per-kind art grip (which would trigger a spurious load
 * when the kind param is invalid). */
export interface RawArtifactState {
  status: ArtifactStatus;
  text?: string;
  errors?: ValidationError[];
}

/** Lifecycle of one TREE in the design set. */
export const TREE_STATUSES = ['idle', 'loading', 'ready', 'error'] as const;
export type TreeStatusKind = (typeof TREE_STATUSES)[number];

/** One entry of `Wyred.Set.Status`, aligned by index with `Wyred.Set`'s
 * `trees`. `watchLive` reports whether the tap's watch/poll loop is running
 * (it runs only while the tap has destinations, and can be disabled). */
export interface TreeStatus {
  status: TreeStatusKind;
  error?: string;
  watchLive: boolean;
}

/**
 * The `Wyred.Census` value — the set-wide union (stem→tree resolution,
 * cross-tree collisions loud, per @wyredjs/artifacts `unionCensus`).
 * - 'empty'   — the design set has no trees (an explicit shape, not a
 *               fabricated zero-row census).
 * - 'loading' — trees exist, first census still in flight.
 * - 'ready'   — `sets` + `collisions` are the honest union of whatever each
 *               tree's census returned (a tree whose census FAILED
 *               contributes its last good census — or nothing — and reports
 *               the failure through `Wyred.Set.Status`).
 */
export type WyredCensus =
  | { status: 'empty' }
  | { status: 'loading' }
  | { status: 'ready'; sets: SetCensusEntry[]; collisions: string[]; loadedAt: string };
