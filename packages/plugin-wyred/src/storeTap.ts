// WyredStoreTap — the ONE tap between ArtifactStores and the context graph
// (GrythWyredUiDesignPlan §3.2, step 1.3). Registered once at the plugin
// root (by index.ts, the next stage); no view ever sees a store.
//
// Responsibilities:
//  - owns per-tree ArtifactStore instances selected by TreeRef.kind
//    ('static' → StaticStore, 'directory' → DirectoryStore below; directory
//    HANDLES are runtime-only tap state registered via setDirectoryHandle —
//    they never serialize);
//  - censuses the set (unionCensus: stem→tree resolution, collisions loud)
//    and publishes Wyred.Census + per-tree Wyred.Set.Status;
//  - loads + validates EVERY artifact on load (schema validation is the ONE
//    permitted computation — checking, not deriving) and resolves the
//    per-kind Wyred.Art.* grips PER DESTINATION via Wyred.Dest.Stem (the
//    destinationParamGrips pattern), plus Wyred.Art.Raw via Dest.Stem+Kind;
//  - caches loaded artifacts keyed (treeIndex, stem, kind) — class-2 cache,
//    ga019 is small; eviction deferred (recorded in the plan);
//  - owns the WATCH/POLL loop (house rule: timers live in taps): a ~3s tick,
//    running only while the tap has destinations, that re-censuses and
//    re-fetches currently-cached artifacts WITH cache busting, compares raw
//    bytes, and updates grips only on change.
//
// THE FENCE: this tap renders-what-was-emitted. It never derives, fixes up,
// or fabricates artifact content; absence publishes as {status:'absent'}.

import {
  BaseTap,
  createAtomValueTap,
  type Grip,
  type GripContext,
} from '@owebeeone/grip-react';
import {
  KINDS,
  SchemaSetupError,
  StaticStore,
  artifactFilename,
  censusFromListing,
  isKind,
  loadSchemaSet,
  unionCensus,
  validate,
  type ArtifactSet,
  type ArtifactStore,
  type DesignSet,
  type Json,
  type Kind,
  type SchemaSet,
  type SetCensus,
  type TreeRef,
} from '@wyredjs/artifacts';
import type {
  ArtifactState,
  RawArtifactState,
  TreeStatus,
  TreeStatusKind,
  WyredCensus,
} from './artifactState';
import {
  WYRED_ART,
  WYRED_ART_RAW,
  WYRED_CENSUS,
  WYRED_DEST_KIND,
  WYRED_DEST_STEM,
  WYRED_SET,
  WYRED_SET_RELOAD,
  WYRED_SET_STATUS,
  WYRED_SET_TAP,
} from './grips';

// ---------------------------------------------------------------------------
// The contract schema set — imported STATICALLY (resolveJsonModule) from the
// sibling wyred-contract checkout, loaded fail-closed at module import: any
// non-whitelisted keyword or ill-styled $ref aborts here, before any
// artifact is ever "validated" against a schema we don't fully understand.
// ---------------------------------------------------------------------------

import allocSchema from '../../../../wyred-contract/schemas/alloc.schema.json';
import baselineSchema from '../../../../wyred-contract/schemas/baseline.schema.json';
import bomSchema from '../../../../wyred-contract/schemas/bom.schema.json';
import cirSchema from '../../../../wyred-contract/schemas/cir.schema.json';
import commonDefs from '../../../../wyred-contract/schemas/common.defs.json';
import connlockSchema from '../../../../wyred-contract/schemas/connlock.schema.json';
import l1Schema from '../../../../wyred-contract/schemas/l1.schema.json';
import l2Schema from '../../../../wyred-contract/schemas/l2.schema.json';
import lifecycleSchema from '../../../../wyred-contract/schemas/lifecycle.schema.json';
import pinmapSchema from '../../../../wyred-contract/schemas/pinmap.schema.json';
import pinmapdiffSchema from '../../../../wyred-contract/schemas/pinmapdiff.schema.json';
import recordsSchema from '../../../../wyred-contract/schemas/records.schema.json';

export const WYRED_SCHEMA_SET: SchemaSet = loadSchemaSet({
  'alloc.schema.json': allocSchema,
  'baseline.schema.json': baselineSchema,
  'bom.schema.json': bomSchema,
  'cir.schema.json': cirSchema,
  'common.defs.json': commonDefs,
  'connlock.schema.json': connlockSchema,
  'l1.schema.json': l1Schema,
  'l2.schema.json': l2Schema,
  'lifecycle.schema.json': lifecycleSchema,
  'pinmap.schema.json': pinmapSchema,
  'pinmapdiff.schema.json': pinmapdiffSchema,
  'records.schema.json': recordsSchema,
});

// Every contract kind must have its schema — fail-closed at import, not on
// the first unlucky load.
for (const k of KINDS) {
  if (!WYRED_SCHEMA_SET.byKind.has(k)) {
    throw new SchemaSetupError(`no schema imported for contract kind "${k}"`);
  }
}

// ---------------------------------------------------------------------------
// The Wyred.Set atom (scope declared in grips.ts) — the tap below reads it
// as a HOME param. index.ts (next stage) registers both at the plugin root.
// ---------------------------------------------------------------------------

export const WyredSetTap = createAtomValueTap(WYRED_SET, {
  initial: { trees: [] } as DesignSet,
  handleGrip: WYRED_SET_TAP,
});

// ---------------------------------------------------------------------------
// DirectoryStore — ArtifactStore over a File System Access directory handle
// (the dev/standalone directory mode). Structural handle types so the tap
// (and tests) never depend on DOM lib specifics; the browser's real
// FileSystemDirectoryHandle satisfies WyredDirectoryHandle as-is.
// ---------------------------------------------------------------------------

export interface WyredDirectoryEntry {
  kind: string; // 'file' | 'directory' in the real API
  name: string;
}
export interface WyredDirectoryFile {
  text(): Promise<string>;
}
export interface WyredDirectoryFileHandle {
  getFile(): Promise<WyredDirectoryFile>;
}
export interface WyredDirectoryHandle {
  values(): AsyncIterable<WyredDirectoryEntry>;
  getFileHandle(name: string): Promise<WyredDirectoryFileHandle>;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** ArtifactStore over a directory handle. Reads go back to the handle every
 * time (no caching here — the tap owns the cache), so the tap's poll tick
 * naturally sees current bytes; cache busting is meaningless for the FS. */
export class DirectoryStore implements ArtifactStore {
  constructor(private readonly handle: WyredDirectoryHandle) {}

  async census(): Promise<ArtifactSet[]> {
    const names: string[] = [];
    for await (const entry of this.handle.values()) {
      if (entry.kind === 'file') names.push(entry.name);
    }
    return censusFromListing(names);
  }

  async load(stem: string, kind: Kind): Promise<Json> {
    const text = await this.raw(stem, kind);
    try {
      return JSON.parse(text) as Json;
    } catch (err) {
      throw new Error(
        `DirectoryStore: ${artifactFilename(stem, kind)} is not valid JSON: ${errorMessage(err)}`,
      );
    }
  }

  async raw(stem: string, kind: Kind): Promise<string> {
    const name = artifactFilename(stem, kind);
    let file: WyredDirectoryFile;
    try {
      file = await (await this.handle.getFileHandle(name)).getFile();
    } catch (err) {
      throw new Error(`DirectoryStore: ${name} absent or unreadable (${errorMessage(err)})`);
    }
    return file.text();
  }
}

// ---------------------------------------------------------------------------
// WyredStoreTap
// ---------------------------------------------------------------------------

export const DEFAULT_POLL_MS = 3000;

export interface WyredStoreTapOptions {
  /** Watch/poll tick interval (ms). */
  pollMs?: number;
  /** false = never start the timer (tests drive pollOnce()/reload() by hand). */
  watch?: boolean;
}

interface TreeRuntime {
  ref: TreeRef;
  store: ArtifactStore | null; // null: directory handle not registered
  bustStore: ArtifactStore | null; // cache-busting twin for reload/poll paths
  status: TreeStatusKind;
  error?: string;
  sets: ArtifactSet[] | null; // this tree's last good census
}

/** The slice of grip-core's Destination this tap reads (structural — the
 * concrete class is not part of grip-core's public export surface). */
interface ArtDestination {
  getContext(): GripContext | undefined;
  getGrips(): ReadonlySet<Grip<unknown>>;
  getDestinationParamValue<T>(grip: Grip<T>): T | undefined;
}

const ART_KIND_BY_GRIP = new Map<Grip<unknown>, Kind>(
  KINDS.map((k) => [WYRED_ART[k] as unknown as Grip<unknown>, k]),
);

// Shared immutable states — stable identities so repeated produces of the
// same logical value don't churn consumers.
const ABSENT_STATE: ArtifactState = Object.freeze({ status: 'absent' });
const LOADING_STATE: ArtifactState = Object.freeze({ status: 'loading' });

const KEY_SEP = '\u0000';
function artKey(treeIndex: number, stem: string, kind: Kind): string {
  return `${treeIndex}${KEY_SEP}${stem}${KEY_SEP}${kind}`;
}
function parseArtKey(key: string): { treeIndex: number; stem: string; kind: Kind } {
  const sep1 = key.indexOf(KEY_SEP);
  const sep2 = key.lastIndexOf(KEY_SEP);
  return {
    treeIndex: Number(key.slice(0, sep1)),
    stem: key.slice(sep1 + 1, sep2),
    kind: key.slice(sep2 + 1) as Kind,
  };
}

export class WyredStoreTap extends BaseTap {
  private readonly pollMs: number;
  private readonly watchEnabled: boolean;

  // Everything async is guarded by an epoch: set changes / reload / detach
  // bump it, and any completion from an older epoch is dropped on the floor.
  private epoch = 0;
  private setFp = '';
  private trees: TreeRuntime[] = [];
  private unioned: SetCensus | null = null;
  private censusValue: WyredCensus = { status: 'empty' };
  private sharedStatus: TreeStatus[] = [];
  private censusFp = '';
  private statusFp = '';

  // Class-2 artifact cache, keyed (treeIndex, stem, kind).
  private readonly cache = new Map<string, ArtifactState>();
  private readonly inFlight = new Set<string>();
  private readonly rawViews = new WeakMap<ArtifactState, RawArtifactState>();

  // Runtime-only directory handles (picker calls setDirectoryHandle).
  private readonly handles = new Map<string, WyredDirectoryHandle>();

  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  private readonly reloadFn = (): void => {
    this.reload();
  };

  constructor(opts: WyredStoreTapOptions = {}) {
    super({
      provides: [
        WYRED_CENSUS,
        WYRED_SET_STATUS,
        WYRED_SET_RELOAD,
        WYRED_ART_RAW,
        ...KINDS.map((k) => WYRED_ART[k]),
      ],
      destinationParamGrips: [WYRED_DEST_STEM, WYRED_DEST_KIND],
      homeParamGrips: [WYRED_SET],
    });
    this.pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
    this.watchEnabled = opts.watch ?? true;
  }

  // --- Tap lifecycle -------------------------------------------------------

  produce(opts?: { destContext?: GripContext }): void {
    if (opts?.destContext) {
      const destination = this.getDestination(opts.destContext);
      if (destination) this.produceDest(destination);
      return;
    }
    for (const d of this.destinations()) this.produceDest(d);
  }

  produceOnParams(paramGrip: Grip<unknown>): void {
    if (paramGrip !== (WYRED_SET as Grip<unknown>)) return;
    const drip = this.paramDrips.get(WYRED_SET);
    this.applySet(drip?.get() as DesignSet | undefined);
  }

  produceOnDestParams(destContext: GripContext | undefined): void {
    if (destContext) this.produce({ destContext });
    else this.produce();
  }

  onConnect(dest: GripContext, grip: Grip<unknown>): void {
    super.onConnect(dest, grip);
    this.maybeStartWatch();
  }

  onDisconnect(dest: GripContext, grip: Grip<unknown>): void {
    super.onDisconnect(dest, grip);
    if ((this.producer?.getDestinations().size ?? 0) === 0) this.stopWatch();
  }

  onDetach(): void {
    this.stopWatch();
    this.epoch += 1; // drop any in-flight async work
    this.cache.clear();
    this.inFlight.clear();
    super.onDetach();
  }

  // --- Public surface (beyond grips) ---------------------------------------

  /** Register a runtime-only directory handle for a `{kind:'directory'}`
   * TreeRef (the set picker calls this). Handles are NEVER serialized; a
   * directory tree without its handle reports a loud 'error' status. */
  setDirectoryHandle(name: string, handle: WyredDirectoryHandle): void {
    this.handles.set(name, handle);
    const rebuilt = new Set<number>();
    this.trees = this.trees.map((t, i) => {
      if (t.ref.kind !== 'directory' || t.ref.name !== name) return t;
      rebuilt.add(i);
      return this.makeRuntime(t.ref);
    });
    if (rebuilt.size === 0) return;
    // The store behind existing cache keys just changed — bump the epoch so any
    // load still in flight against the OLD handle is dropped (it would pass the
    // stale-epoch guard and publish the wrong directory's bytes otherwise), and
    // clear inFlight so the rebuilt trees can re-issue.
    this.epoch += 1;
    const epoch = this.epoch;
    this.inFlight.clear();
    for (const key of [...this.cache.keys()]) {
      if (rebuilt.has(parseArtKey(key).treeIndex)) this.cache.delete(key);
    }
    void this.refreshCensus(epoch, { bust: false, background: false });
  }

  /** Manual reload — the escape hatch (also published via Wyred.Set.Reload):
   * drop the cache, re-census with cache busting, re-resolve destinations. */
  reload(): void {
    if (this.trees.length === 0) return;
    // Remember what was loaded so we can re-fetch it WITH cache busting — the
    // escape hatch must defeat a stale browser HTTP cache, which a plain
    // ensureLoad (non-busting store) would not.
    const staleKeys = [...this.cache.keys()];
    this.epoch += 1;
    const epoch = this.epoch;
    this.cache.clear();
    this.inFlight.clear();
    void this.refreshCensus(epoch, { bust: true, background: false }).then(() => {
      if (epoch !== this.epoch) return;
      for (const key of staleKeys) {
        const { treeIndex, stem, kind } = parseArtKey(key);
        this.ensureLoad(key, treeIndex, stem, kind, true);
      }
      this.produceArt();
    });
  }

  /** One watch tick: re-census every tree + re-fetch every cached artifact,
   * both with cache busting; grips update only where bytes/census changed.
   * Public so tests (and later a window-focus handler) can drive it without
   * the timer. */
  async pollOnce(): Promise<void> {
    if (this.polling || !this.homeContext) return;
    this.polling = true;
    const epoch = this.epoch;
    try {
      await this.refreshCensus(epoch, { bust: true, background: true });
      if (epoch !== this.epoch) return;
      await this.refetchCached(epoch);
    } finally {
      this.polling = false;
    }
  }

  // --- The design set ------------------------------------------------------

  private applySet(set: DesignSet | undefined): void {
    const next = set ?? { trees: [] };
    const fp = JSON.stringify(next.trees);
    if (fp === this.setFp) return;
    this.setFp = fp;
    this.epoch += 1;
    const epoch = this.epoch;
    this.cache.clear();
    this.inFlight.clear();
    this.trees = next.trees.map((ref) => this.makeRuntime(ref));
    this.unioned = null;
    this.censusValue = this.trees.length === 0 ? { status: 'empty' } : { status: 'loading' };
    this.publishShared();
    this.produceArt(); // destinations re-resolve against the new set
    if (this.trees.length > 0) {
      void this.refreshCensus(epoch, { bust: false, background: false });
    }
    this.maybeStartWatch();
  }

  private makeRuntime(ref: TreeRef): TreeRuntime {
    if (ref.kind === 'static') {
      return {
        ref,
        store: new StaticStore(ref.baseUrl),
        bustStore: new StaticStore(ref.baseUrl, { cacheBust: true }),
        status: 'idle',
        sets: null,
      };
    }
    const handle = this.handles.get(ref.name);
    if (!handle) {
      return {
        ref,
        store: null,
        bustStore: null,
        status: 'error',
        error:
          `no directory handle registered for "${ref.name}" — directory access is ` +
          `runtime-only (handles never serialize); re-pick the directory`,
        sets: null,
      };
    }
    const store = new DirectoryStore(handle);
    return { ref, store, bustStore: store, status: 'idle', sets: null };
  }

  // --- Census --------------------------------------------------------------

  private async refreshCensus(
    epoch: number,
    opts: { bust: boolean; background: boolean },
  ): Promise<void> {
    if (epoch !== this.epoch) return;
    if (this.trees.length === 0) {
      this.unioned = null;
      this.censusValue = { status: 'empty' };
      this.publishShared();
      return;
    }
    if (!opts.background) {
      for (const t of this.trees) {
        if (t.store) {
          t.status = 'loading';
          t.error = undefined;
        }
      }
      this.publishShared();
    }
    await Promise.all(
      this.trees.map(async (t) => {
        const store = opts.bust ? t.bustStore : t.store;
        if (!store) return; // missing handle — status is already 'error'
        try {
          const sets = await store.census();
          if (epoch !== this.epoch) return;
          t.sets = sets;
          t.status = 'ready';
          t.error = undefined;
        } catch (err) {
          if (epoch !== this.epoch) return;
          t.status = 'error';
          t.error = errorMessage(err);
          // t.sets keeps the last good census: a transient poll failure must
          // not blank the desk — the failure is loud via Wyred.Set.Status.
        }
      }),
    );
    if (epoch !== this.epoch) return;
    const union = unionCensus(this.trees.map((t) => ({ tree: t.ref, sets: t.sets ?? [] })));
    this.unioned = union;
    this.censusValue = {
      status: 'ready',
      sets: union.sets,
      collisions: union.collisions,
      loadedAt: new Date().toISOString(),
    };
    const censusChanged = this.publishShared();
    // Census changes can re-route stem→tree resolution for any destination.
    if (censusChanged) this.produceArt();
  }

  /** Publish Wyred.Census + Wyred.Set.Status to every destination, but only
   * when their content actually changed (loadedAt excluded from the census
   * fingerprint so a quiet poll tick publishes nothing). Returns whether the
   * CENSUS changed. */
  private publishShared(): boolean {
    this.sharedStatus = this.trees.map((t) => ({
      status: t.status,
      ...(t.error !== undefined ? { error: t.error } : {}),
      watchLive: this.timer !== null,
    }));
    const statusFp = JSON.stringify(this.sharedStatus);
    const c = this.censusValue;
    const censusFp =
      c.status === 'ready'
        ? JSON.stringify({ status: c.status, sets: c.sets, collisions: c.collisions })
        : JSON.stringify(c);
    const updates = new Map<Grip<unknown>, unknown>();
    const censusChanged = censusFp !== this.censusFp;
    if (censusChanged) {
      this.censusFp = censusFp;
      updates.set(WYRED_CENSUS as Grip<unknown>, this.censusValue);
    }
    if (statusFp !== this.statusFp) {
      this.statusFp = statusFp;
      updates.set(WYRED_SET_STATUS as Grip<unknown>, this.sharedStatus);
    }
    if (updates.size > 0) this.publish(updates);
    return censusChanged;
  }

  // --- Per-destination artifact resolution ---------------------------------

  private destinations(): ArtDestination[] {
    return Array.from(this.producer?.getDestinations().values() ?? []);
  }

  private produceDest(dest: ArtDestination): void {
    const ctx = dest.getContext();
    if (!ctx) return;
    const updates = new Map<Grip<unknown>, unknown>();
    for (const grip of dest.getGrips()) {
      if (grip === (WYRED_CENSUS as Grip<unknown>)) updates.set(grip, this.censusValue);
      else if (grip === (WYRED_SET_STATUS as Grip<unknown>)) updates.set(grip, this.sharedStatus);
      else if (grip === (WYRED_SET_RELOAD as Grip<unknown>)) updates.set(grip, this.reloadFn);
      else if (grip === (WYRED_ART_RAW as Grip<unknown>)) updates.set(grip, this.rawStateFor(dest));
      else {
        const kind = ART_KIND_BY_GRIP.get(grip);
        if (kind !== undefined) updates.set(grip, this.artStateFor(dest, kind));
      }
    }
    if (updates.size > 0) this.publish(updates, ctx);
  }

  /** Re-publish ONLY art/raw grips for every destination (census/status ride
   * publishShared) — used when resolution inputs changed set-wide. */
  private produceArt(): void {
    for (const dest of this.destinations()) {
      const ctx = dest.getContext();
      if (!ctx) continue;
      const updates = new Map<Grip<unknown>, unknown>();
      for (const grip of dest.getGrips()) {
        if (grip === (WYRED_ART_RAW as Grip<unknown>)) updates.set(grip, this.rawStateFor(dest));
        else {
          const kind = ART_KIND_BY_GRIP.get(grip);
          if (kind !== undefined) updates.set(grip, this.artStateFor(dest, kind));
        }
      }
      if (updates.size > 0) this.publish(updates, ctx);
    }
  }

  /** Publish art/raw grips only to destinations whose resolution lands on a
   * key in `changed` — the watch loop's "update grips only on change". */
  private publishArtChanges(changed: ReadonlySet<string>): void {
    if (changed.size === 0) return;
    for (const dest of this.destinations()) {
      const ctx = dest.getContext();
      if (!ctx) continue;
      const updates = new Map<Grip<unknown>, unknown>();
      for (const grip of dest.getGrips()) {
        if (grip === (WYRED_ART_RAW as Grip<unknown>)) {
          const rawKind = dest.getDestinationParamValue(WYRED_DEST_KIND);
          if (!isKind(rawKind)) continue;
          const r = this.resolveKey(dest, rawKind);
          if (r !== null && r !== 'loading' && changed.has(r.key)) {
            updates.set(grip, this.rawStateFor(dest));
          }
          continue;
        }
        const kind = ART_KIND_BY_GRIP.get(grip);
        if (kind === undefined) continue;
        const r = this.resolveKey(dest, kind);
        if (r !== null && r !== 'loading' && changed.has(r.key)) {
          updates.set(grip, this.artStateFor(dest, kind));
        }
      }
      if (updates.size > 0) this.publish(updates, ctx);
    }
  }

  /** stem (dest param) × kind → cache key, via the set-wide census.
   * 'loading' = census not in yet; null = unresolvable → 'absent' (no stem,
   * unknown stem, cross-tree collision — the census carries the loud error —
   * or a kind the tree never emitted). */
  private resolveKey(
    dest: ArtDestination,
    kind: Kind,
  ): { key: string; treeIndex: number; stem: string } | 'loading' | null {
    const stem = dest.getDestinationParamValue(WYRED_DEST_STEM);
    if (typeof stem !== 'string' || stem === '') return null;
    if (this.unioned === null) return this.trees.length > 0 ? 'loading' : null;
    const entry = this.unioned.sets.find((s) => s.stem === stem);
    if (!entry || !entry.kinds.includes(kind)) return null;
    return { key: artKey(entry.treeIndex, stem, kind), treeIndex: entry.treeIndex, stem };
  }

  private artStateFor(dest: ArtDestination, kind: Kind): ArtifactState {
    const resolved = this.resolveKey(dest, kind);
    if (resolved === 'loading') return LOADING_STATE;
    if (resolved === null) return ABSENT_STATE;
    const cached = this.cache.get(resolved.key);
    if (cached) return cached;
    this.ensureLoad(resolved.key, resolved.treeIndex, resolved.stem, kind);
    return LOADING_STATE;
  }

  private rawStateFor(dest: ArtDestination): RawArtifactState {
    const kind = dest.getDestinationParamValue(WYRED_DEST_KIND);
    if (!isKind(kind)) return this.rawViewOf(ABSENT_STATE);
    return this.rawViewOf(this.artStateFor(dest, kind));
  }

  /** Raw-view projection of an ArtifactState, memoized per state so repeated
   * produces keep a stable identity. Carries `errors` so the raw view reads
   * everything it needs from this one grip. */
  private rawViewOf(state: ArtifactState): RawArtifactState {
    let view = this.rawViews.get(state);
    if (!view) {
      view = {
        status: state.status,
        ...(state.raw !== undefined ? { text: state.raw } : {}),
        ...(state.errors !== undefined ? { errors: state.errors } : {}),
      };
      this.rawViews.set(state, view);
    }
    return view;
  }

  // --- Loading + validation (the one permitted computation) ----------------

  private ensureLoad(key: string, treeIndex: number, stem: string, kind: Kind, bust = false): void {
    if (this.inFlight.has(key) || this.cache.has(key)) return;
    const tree = this.trees[treeIndex];
    // `bust` (reload path) forces the cache-busting twin so a stale browser
    // HTTP cache can't re-serve old bytes; steady-state loads use the plain
    // store so legitimate HTTP caching still helps.
    const store = bust ? (tree?.bustStore ?? tree?.store) : tree?.store;
    if (!store) return;
    this.inFlight.add(key);
    const epoch = this.epoch;
    void (async () => {
      let state: ArtifactState;
      try {
        state = this.stateFromRaw(kind, await store.raw(stem, kind));
      } catch (err) {
        // Censused but unreadable: no bytes → no content. Rendered as absent,
        // with the failure carried loudly in errors — never fabricated.
        state = {
          status: 'absent',
          errors: [{ path: '/', message: `[load] ${errorMessage(err)}` }],
        };
      }
      this.inFlight.delete(key);
      if (epoch !== this.epoch) return;
      this.cache.set(key, state);
      this.publishArtChanges(new Set([key]));
    })();
  }

  private stateFromRaw(kind: Kind, raw: string): ArtifactState {
    let json: Json;
    try {
      json = JSON.parse(raw) as Json;
    } catch (err) {
      return {
        status: 'invalid',
        raw,
        errors: [{ path: '/', message: `[json] not valid JSON: ${errorMessage(err)}` }],
      };
    }
    const verdict = validate(WYRED_SCHEMA_SET, kind, json);
    if (verdict.ok) return { status: 'ok', json, raw };
    return { status: 'invalid', json, raw, errors: verdict.errors };
  }

  /** Re-fetch every cached artifact with cache busting; update + publish only
   * where the raw BYTES differ from what we hold. */
  private async refetchCached(epoch: number): Promise<void> {
    const changed = new Set<string>();
    await Promise.all(
      [...this.cache.keys()].map(async (key) => {
        const { treeIndex, stem, kind } = parseArtKey(key);
        const store = this.trees[treeIndex]?.bustStore;
        if (!store) return;
        let next: ArtifactState;
        try {
          const raw = await store.raw(stem, kind);
          if (this.cache.get(key)?.raw === raw) return; // bytes unchanged
          next = this.stateFromRaw(kind, raw);
        } catch (err) {
          if (this.cache.get(key)?.status === 'absent') return; // already absent
          next = {
            status: 'absent',
            errors: [{ path: '/', message: `[load] ${errorMessage(err)}` }],
          };
        }
        if (epoch !== this.epoch) return;
        this.cache.set(key, next);
        changed.add(key);
      }),
    );
    if (epoch !== this.epoch) return;
    this.publishArtChanges(changed);
  }

  // --- The watch/poll loop (timers live in taps) ----------------------------

  private maybeStartWatch(): void {
    if (!this.watchEnabled || this.timer !== null) return;
    if ((this.producer?.getDestinations().size ?? 0) === 0) return;
    this.timer = setInterval(() => {
      void this.pollOnce();
    }, this.pollMs);
    this.publishShared(); // watchLive flips true
  }

  private stopWatch(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
    this.publishShared(); // watchLive flips false
  }
}
