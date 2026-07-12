import type { AtomTapHandle, Grip } from '@owebeeone/grip-react';
import { defineGrip } from '@grythjs/plugin-api';
import type { GrythPlugin } from '@grythjs/plugin-api';
import { KINDS, type DesignSet, type Kind } from '@wyredjs/artifacts';
import type {
  ArtifactState,
  RawArtifactState,
  TreeStatus,
  WyredCensus,
} from './artifactState';

// The plugin identity: the grip IS the typed key into Plugins.Registry
// (gryth-ui/dev-docs/GrythPluginContract.md — grip-keyed, typed end to end).
// All wyred grips are minted through @grythjs/plugin-api's defineGrip so
// they live in the HOST's one GripRegistry (GrythWyredUiDesignPlan §3.1).
export const WYRED_PLUGIN = defineGrip<GrythPlugin>('Wyred.Plugin');

// ---------------------------------------------------------------------------
// The design set (GrythWyredUiDesignPlan §3.2 grip inventory)
// ---------------------------------------------------------------------------

// Scope: DOC-intent (the set is the workspace unit the journeys want shared);
// a plain LOCAL atom today — environ now, doc-promotable, same grip either
// way. Directory HANDLES never live in this value (runtime-only tap state,
// registered on WyredStoreTap via setDirectoryHandle); only all-static sets
// are shareable/roamable.
export const WYRED_SET = defineGrip<DesignSet>('Wyred.Set', { trees: [] });
export const WYRED_SET_TAP = defineGrip<AtomTapHandle<DesignSet>>('Wyred.Set.Tap');

// Scope: class-2 source values, provided by WyredStoreTap (registered once at
// the plugin root by index.ts — the next stage).
// Per-tree load/watch statuses, aligned by index with WYRED_SET's trees.
export const WYRED_SET_STATUS = defineGrip<TreeStatus[]>('Wyred.Set.Status');
// Manual-reload escape hatch: a () => void published by WyredStoreTap (the
// handle-grip pattern for a tap whose "setter" is an action, not a value).
export const WYRED_SET_RELOAD = defineGrip<() => void>('Wyred.Set.Reload');

// The set-wide census union — stems × kinds present, per-stem source tree,
// cross-tree stem collisions loud ('empty' is an explicit no-trees shape).
export const WYRED_CENSUS = defineGrip<WyredCensus>('Wyred.Census');

// ---------------------------------------------------------------------------
// Per-kind artifact grips (class-2 source, resolved PER DESTINATION)
// ---------------------------------------------------------------------------

// One typed grip per contract kind — Wyred.Art.l1 … Wyred.Art.cir — each
// resolving against the destination context's Wyred.Dest.Stem (the
// destinationParamGrips pattern). Absent is a rendered state; content is
// never fabricated.
export const WYRED_ART = Object.fromEntries(
  KINDS.map((k) => [k, defineGrip<ArtifactState>(`Wyred.Art.${k}`)]),
) as Record<Kind, Grip<ArtifactState>>;

// Exact bytes for the raw view / SCHEMA_INVALID fallback, resolved per
// destination via Wyred.Dest.Stem + Wyred.Dest.Kind.
export const WYRED_ART_RAW = defineGrip<RawArtifactState>('Wyred.Art.Raw');

// ---------------------------------------------------------------------------
// Destination params (INSTANCE scope: per-tab atoms, seeded by the views
// stage from each tab's opening link via tabTaps)
// ---------------------------------------------------------------------------

// Which stem this window shows (stems address boards within the set).
export const WYRED_DEST_STEM = defineGrip<string>('Wyred.Dest.Stem');
export const WYRED_DEST_STEM_TAP = defineGrip<AtomTapHandle<string>>('Wyred.Dest.Stem.Tap');
// Which kind the raw view shows.
export const WYRED_DEST_KIND = defineGrip<Kind>('Wyred.Dest.Kind');
export const WYRED_DEST_KIND_TAP = defineGrip<AtomTapHandle<Kind>>('Wyred.Dest.Kind.Tap');
