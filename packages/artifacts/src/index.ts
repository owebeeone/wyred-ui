// @wyredjs/artifacts — pure wyred domain library: kinds, the ArtifactStore
// seam (WyredUiDesign §3.1 verbatim) + census parsing, StaticStore, and the
// design-set model with set-wide stem resolution. ZERO dependencies — no
// grip, no react, node-testable (GrythWyredUiDesignPlan §3.1/§3.2).
//
// Phase 1.1 + the 1.2 validator port. Next stages wire in: DirectoryStore +
// the tap layer (1.3), entity URIs and the entity index (Phase 2).
export * from './kinds';
export * from './store';
export * from './staticStore';
export * from './set';
export * from './validate';
// Both kinds.ts and validate.ts (self-contained by design) declare a `Json`;
// they are structurally identical — kinds' is the canonical export.
export type { Json } from './kinds';
