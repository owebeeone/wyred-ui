// WyredStoreTap over the REAL ga019 goldens, served by a node:http server
// that mimics `python3 -m http.server`'s autoindex (the staticStore.test.ts
// server pattern). Expectations are derived from directory listings — no
// hardcoded counts (house rule). The watch TIMER stays OFF ({watch:false});
// the loop's machinery is driven by hand via pollOnce()/the reload handle.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAtomValueTap, type Drip, type Grip, type GripContext } from '@owebeeone/grip-react';
import { grok } from '@grythjs/plugin-api';
import { artifactFilename, isKind, type Kind } from '@wyredjs/artifacts';
import {
  WYRED_ART,
  WYRED_ART_RAW,
  WYRED_CENSUS,
  WYRED_DEST_KIND,
  WYRED_DEST_KIND_TAP,
  WYRED_DEST_STEM,
  WYRED_DEST_STEM_TAP,
  WYRED_SET_RELOAD,
  WYRED_SET_STATUS,
} from './grips';
import { WyredSetTap, WyredStoreTap, type WyredDirectoryHandle } from './storeTap';

const here = fileURLToPath(new URL('.', import.meta.url));
// packages/plugin-wyred/src -> wyred-ui -> wyred-wz -> wyred-contract
const GOLDENS_DIR = join(here, '../../../../wyred-contract/goldens/ga019');
const FIXTURES_DIR = join(here, '../../../../wyred-contract/tests/fixtures');

// --------------------------------------------------------------------------
// Test server: one route per directory, autoindex personality (no manifest).
// --------------------------------------------------------------------------

const liveDir = mkdtempSync(join(tmpdir(), 'wyred-taps-'));
const routes = new Map<string, string>([
  ['goldens', GOLDENS_DIR],
  ['mutants', FIXTURES_DIR],
  ['live', liveDir],
]);

const fileNames = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => d.name);

function autoindexHtml(names: string[]): string {
  const items = names
    .map((n) => `<li><a href="${encodeURIComponent(n)}">${n}</a></li>`)
    .join('\n');
  return (
    '<!DOCTYPE HTML>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<title>Directory listing for /</title>\n</head>\n<body>\n' +
    '<h1>Directory listing for /</h1>\n<hr>\n<ul>\n' +
    items +
    '\n</ul>\n<hr>\n</body>\n</html>\n'
  );
}

let server: Server;
let base = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const [, mode, ...restSegs] = url.pathname.split('/');
    const send = (status: number, body: string, type = 'text/plain') => {
      res.writeHead(status, { 'content-type': type });
      res.end(body);
    };
    const dir = routes.get(mode ?? '');
    if (dir === undefined) return send(404, 'not found');
    const rest = decodeURIComponent(restSegs.join('/'));
    const names = fileNames(dir);
    if (rest === '') return send(200, autoindexHtml(names), 'text/html; charset=utf-8');
    if (rest === 'census.json') return send(404, 'no manifest on this route');
    if (names.includes(rest)) return send(200, readFileSync(join(dir, rest), 'utf8'));
    return send(404, 'no such file');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
  rmSync(liveDir, { recursive: true, force: true });
});

// --------------------------------------------------------------------------
// Grip runtime: the set atom + ONE store tap at the root (as index.ts will
// register them), per-"tab" child contexts carrying Wyred.Dest.* atoms.
// --------------------------------------------------------------------------

const storeTap = new WyredStoreTap({ watch: false });
grok.registerTap(WyredSetTap);
grok.registerTap(storeTap);

const root = grok.mainPresentationContext;
const held: GripContext[] = []; // strong refs — contexts must outlive the test

function tabContext(stem?: string, kind?: Kind): GripContext {
  const ctx = root.createChild();
  if (stem !== undefined) {
    ctx.registerTap(createAtomValueTap(WYRED_DEST_STEM, { initial: stem, handleGrip: WYRED_DEST_STEM_TAP }));
  }
  if (kind !== undefined) {
    ctx.registerTap(createAtomValueTap(WYRED_DEST_KIND, { initial: kind, handleGrip: WYRED_DEST_KIND_TAP }));
  }
  held.push(ctx);
  return ctx;
}

function dripAt<T>(ctx: GripContext, grip: Grip<T>): Drip<T> {
  const d = ctx.getOrCreateConsumer(grip);
  d.subscribe(() => {});
  return d;
}

// Independent right-parse of a listing (test-side expectations).
function stemKinds(dir: string): Map<string, Set<string>> {
  const stems = new Map<string, Set<string>>();
  for (const n of fileNames(dir)) {
    if (!n.endsWith('.json')) continue;
    const segs = n.slice(0, -'.json'.length).split('.');
    if (segs.length < 2) continue;
    const kind = segs[segs.length - 1]!;
    const stem = segs.slice(0, -1).join('.');
    if (stem === '' || !isKind(kind)) continue;
    let set = stems.get(stem);
    if (!set) stems.set(stem, (set = new Set()));
    set.add(kind);
  }
  return stems;
}

const POLL = { timeout: 5000 } as const;

describe('WyredStoreTap census over the real goldens', () => {
  it('Wyred.Census resolves the set-wide union; statuses go ready', async () => {
    WyredSetTap.set({ trees: [{ kind: 'static', baseUrl: `${base}/goldens` }] });
    const census = dripAt(root, WYRED_CENSUS);
    await expect.poll(() => census.get()?.status, POLL).toBe('ready');

    const c = census.get()!;
    if (c.status !== 'ready') throw new Error('unreachable');
    const expected = stemKinds(GOLDENS_DIR);
    expect(expected.size).toBeGreaterThan(0); // goldens tree must be present
    expect(new Set(c.sets.map((s) => s.stem))).toEqual(new Set(expected.keys()));
    for (const s of c.sets) {
      expect(new Set(s.kinds)).toEqual(expected.get(s.stem));
      expect(s.treeIndex).toBe(0);
    }
    expect(c.collisions).toEqual([]);

    const status = dripAt(root, WYRED_SET_STATUS);
    await expect.poll(() => status.get()?.[0]?.status, POLL).toBe('ready');
    expect(status.get()).toHaveLength(1);
    expect(status.get()![0]!.watchLive).toBe(false); // timer off in tests
    expect(status.get()![0]!.error).toBeUndefined();
  }, 15000);

  it('Wyred.Art.l2 resolves ok per destination, with the exact emitted bytes', async () => {
    WyredSetTap.set({ trees: [{ kind: 'static', baseUrl: `${base}/goldens` }] });
    const stem = [...stemKinds(GOLDENS_DIR).entries()]
      .filter(([, kinds]) => kinds.has('l2'))
      .map(([s]) => s)
      .sort()[0];
    expect(stem).toBeDefined();

    const ctx = tabContext(stem, 'l2');
    const art = dripAt(ctx, WYRED_ART.l2);
    await expect.poll(() => art.get()?.status, POLL).toBe('ok');

    const bytes = readFileSync(join(GOLDENS_DIR, artifactFilename(stem!, 'l2')), 'utf8');
    const state = art.get()!;
    expect(state.raw).toBe(bytes);
    expect(state.json).toEqual(JSON.parse(bytes));
    expect(state.errors).toBeUndefined();

    // The raw view resolves the same bytes via Dest.Stem + Dest.Kind.
    const raw = dripAt(ctx, WYRED_ART_RAW);
    await expect.poll(() => raw.get()?.status, POLL).toBe('ok');
    expect(raw.get()!.text).toBe(bytes);
  }, 15000);

  it("absence is rendered, never fabricated: intent_03_addr_collision has l1, no l2", async () => {
    WyredSetTap.set({ trees: [{ kind: 'static', baseUrl: `${base}/goldens` }] });
    // Guard: the stem must really be an L1-only golden (read, not assumed).
    const kinds = stemKinds(GOLDENS_DIR).get('intent_03_addr_collision');
    expect(kinds).toEqual(new Set(['l1']));

    const ctx = tabContext('intent_03_addr_collision');
    const l1 = dripAt(ctx, WYRED_ART.l1);
    const l2 = dripAt(ctx, WYRED_ART.l2);
    await expect.poll(() => l1.get()?.status, POLL).toBe('ok');
    await expect.poll(() => l2.get()?.status, POLL).toBe('absent');
    expect(l2.get()!.json).toBeUndefined();
    expect(l2.get()!.raw).toBeUndefined();
  }, 15000);
});

describe('validation on load (mutant fixtures)', () => {
  it('a mutant artifact loads as invalid, with errors and the raw bytes', async () => {
    WyredSetTap.set({ trees: [{ kind: 'static', baseUrl: `${base}/mutants` }] });
    // Guard: the committed fixture exists (read the tree, no assumptions).
    const name = artifactFilename('mut_l2_bad_enum', 'l2');
    expect(fileNames(FIXTURES_DIR)).toContain(name);

    const ctx = tabContext('mut_l2_bad_enum', 'l2');
    const art = dripAt(ctx, WYRED_ART.l2);
    await expect.poll(() => art.get()?.status, POLL).toBe('invalid');

    const state = art.get()!;
    expect(state.errors!.length).toBeGreaterThan(0);
    expect(state.raw).toBe(readFileSync(join(FIXTURES_DIR, name), 'utf8'));

    // The raw view is the honest fallback for the invalid artifact.
    const raw = dripAt(ctx, WYRED_ART_RAW);
    await expect.poll(() => raw.get()?.status, POLL).toBe('invalid');
    expect(raw.get()!.text).toBe(state.raw);
  }, 15000);
});

describe('the watch machinery, driven by hand (timer off)', () => {
  it('pollOnce re-fetches cached bytes and re-censuses; reload flips validity', async () => {
    const goldenL1 = [...stemKinds(GOLDENS_DIR).entries()]
      .filter(([, kinds]) => kinds.has('l1'))
      .map(([s]) => s)
      .sort()[0]!;
    const bytesA = readFileSync(join(GOLDENS_DIR, artifactFilename(goldenL1, 'l1')), 'utf8');
    const bytesB = `${bytesA}\n`; // different bytes, still the same valid JSON

    writeFileSync(join(liveDir, 'live_probe.l1.json'), bytesA);
    WyredSetTap.set({ trees: [{ kind: 'static', baseUrl: `${base}/live` }] });

    const ctx = tabContext('live_probe');
    const art = dripAt(ctx, WYRED_ART.l1);
    await expect.poll(() => art.get()?.status, POLL).toBe('ok');
    expect(art.get()!.raw).toBe(bytesA);

    // Changed bytes are picked up by a tick — but only as a CHANGE.
    writeFileSync(join(liveDir, 'live_probe.l1.json'), bytesB);
    await storeTap.pollOnce();
    await expect.poll(() => art.get()?.raw, POLL).toBe(bytesB);
    expect(art.get()!.status).toBe('ok');

    // A tick also re-censuses: stems that appear later join the census.
    const census = dripAt(root, WYRED_CENSUS);
    writeFileSync(join(liveDir, 'late_arrival.l1.json'), bytesA);
    await storeTap.pollOnce();
    await expect
      .poll(() => {
        const c = census.get();
        return c?.status === 'ready' && c.sets.some((s) => s.stem === 'late_arrival');
      }, POLL)
      .toBe(true);

    // The manual-reload escape hatch (the Wyred.Set.Reload handle) refetches
    // everything; bytes that went bad now validate as invalid — loudly.
    const reload = dripAt(ctx, WYRED_SET_RELOAD);
    await expect.poll(() => reload.get(), POLL).toBeDefined();
    const mutantL1 = readFileSync(join(FIXTURES_DIR, 'mut_l1_drop_required.l1.json'), 'utf8');
    writeFileSync(join(liveDir, 'live_probe.l1.json'), mutantL1);
    reload.get()!();
    await expect.poll(() => art.get()?.status, POLL).toBe('invalid');
    expect(art.get()!.errors!.length).toBeGreaterThan(0);
    expect(art.get()!.raw).toBe(mutantL1);
  }, 15000);
});

describe('directory trees (runtime-only handles)', () => {
  function fakeHandle(files: Map<string, string>): WyredDirectoryHandle {
    return {
      async *values() {
        for (const name of files.keys()) yield { kind: 'file', name };
      },
      getFileHandle(name: string) {
        const text = files.get(name);
        if (text === undefined) return Promise.reject(new Error(`no such file: ${name}`));
        return Promise.resolve({
          getFile: () => Promise.resolve({ text: () => Promise.resolve(text) }),
        });
      },
    };
  }

  it('a directory tree without its handle errors loudly; the setter heals it', async () => {
    WyredSetTap.set({ trees: [{ kind: 'directory', name: 'mem-tree' }] });
    const status = dripAt(root, WYRED_SET_STATUS);
    await expect.poll(() => status.get()?.[0]?.status, POLL).toBe('error');
    expect(status.get()![0]!.error).toMatch(/mem-tree/);

    const goldenL1 = [...stemKinds(GOLDENS_DIR).entries()]
      .filter(([, kinds]) => kinds.has('l1'))
      .map(([s]) => s)
      .sort()[0]!;
    const bytes = readFileSync(join(GOLDENS_DIR, artifactFilename(goldenL1, 'l1')), 'utf8');
    storeTap.setDirectoryHandle(
      'mem-tree',
      fakeHandle(new Map([[artifactFilename('mem_board', 'l1'), bytes]])),
    );
    await expect.poll(() => status.get()?.[0]?.status, POLL).toBe('ready');

    const ctx = tabContext('mem_board');
    const art = dripAt(ctx, WYRED_ART.l1);
    await expect.poll(() => art.get()?.status, POLL).toBe('ok');
    expect(art.get()!.raw).toBe(bytes);
  }, 15000);
});
