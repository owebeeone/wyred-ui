// StaticStore against the REAL goldens tree, served by a node:http server
// that mimics `python3 -m http.server`'s autoindex HTML (and, on other
// routes, the census.json manifest convention). Every expectation is
// derived from the directory listing — no hardcoded counts (house rule).
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isKind } from './kinds';
import { StaticStore, parseAutoindexHtml, parseCensusManifest } from './staticStore';
import { artifactFilename, type ArtifactSet } from './store';

const GOLDENS_DIR = fileURLToPath(
  new URL('../../../../wyred-contract/goldens/ga019', import.meta.url),
);

const goldenNames = (): string[] =>
  readdirSync(GOLDENS_DIR, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => d.name);

// The autoindex shape python3 -m http.server serves (hrefs URI-quoted).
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

// One server, several census-discovery personalities by path prefix:
//   /auto        autoindex listing; census.json 404s        (fallback path)
//   /manifest    census.json manifest; NO listing served    (manifest path)
//   /badmanifest census.json is not JSON; listing works     (parse-fail fallback)
//   /wrongshape  census.json is JSON of the wrong shape     (shape-fail fallback)
//   anything else: 404 everywhere                           (error path)
let server: Server;
let base = '';
const requests: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    requests.push(req.url ?? '');
    const url = new URL(req.url ?? '/', 'http://localhost');
    const [, mode, ...restSegs] = url.pathname.split('/');
    const rest = decodeURIComponent(restSegs.join('/'));
    const send = (status: number, body: string, type = 'text/plain') => {
      res.writeHead(status, { 'content-type': type });
      res.end(body);
    };
    const names = goldenNames();
    if (mode === 'auto' || mode === 'manifest' || mode === 'badmanifest' || mode === 'wrongshape') {
      if (rest === 'census.json') {
        if (mode === 'manifest') return send(200, JSON.stringify({ files: names }), 'application/json');
        if (mode === 'badmanifest') return send(200, 'this is {not json', 'application/json');
        if (mode === 'wrongshape') return send(200, JSON.stringify({ nope: true }), 'application/json');
        return send(404, 'census.json not served on this route');
      }
      if (rest === '') {
        // /manifest serves NO listing — proving census came from the manifest.
        if (mode === 'manifest') return send(404, 'no autoindex on this route');
        return send(200, autoindexHtml(names), 'text/html; charset=utf-8');
      }
      if (names.includes(rest)) return send(200, readFileSync(join(GOLDENS_DIR, rest), 'utf8'));
      return send(404, 'no such file');
    }
    return send(404, 'not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
});

// Independent right-parse of the listing (test-side expectations).
function expectedStemKinds(names: string[]): Map<string, Set<string>> {
  const stems = new Map<string, Set<string>>();
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    const segs = n.slice(0, -'.json'.length).split('.');
    if (segs.length < 2) continue;
    const kind = segs[segs.length - 1];
    const stem = segs.slice(0, -1).join('.');
    if (stem === '' || !isKind(kind)) continue;
    let set = stems.get(stem);
    if (!set) stems.set(stem, (set = new Set()));
    set.add(kind);
  }
  return stems;
}

function assertMatchesGoldens(census: ArtifactSet[]) {
  const names = goldenNames();
  expect(names.length).toBeGreaterThan(0); // goldens tree must be present
  const expected = expectedStemKinds(names);
  expect(expected.size).toBeGreaterThan(0);

  // Every *.json artifact in the dir appears with the correct stem/kind —
  // and nothing else does. Counts read from the listing, not hardcoded.
  expect(new Set(census.map((s) => s.stem))).toEqual(new Set(expected.keys()));
  for (const s of census) {
    expect(new Set(s.kinds)).toEqual(expected.get(s.stem));
  }
  const expectedFileCount = [...expected.values()].reduce((n, kinds) => n + kinds.size, 0);
  expect(census.reduce((n, s) => n + s.kinds.length, 0)).toBe(expectedFileCount);
}

describe('StaticStore census over the real goldens (autoindex fallback)', () => {
  it('censuses every artifact in the directory listing', async () => {
    const census = await new StaticStore(`${base}/auto`).census();
    assertMatchesGoldens(census);
  });

  it('the two L1-only stems census with kinds [l1] only — honest partial rows', async () => {
    const census = await new StaticStore(`${base}/auto`).census();
    for (const stem of ['intent_03_addr_collision', 'intent_07_voltage_mismatch']) {
      const row = census.find((s) => s.stem === stem);
      expect(row, `stem ${stem} missing from census`).toBeDefined();
      expect(row!.kinds).toEqual(['l1']);
    }
  });

  it('non-JSON siblings land in extras (intent_10_spice_divider.cir)', async () => {
    const census = await new StaticStore(`${base}/auto`).census();
    const row = census.find((s) => s.stem === 'intent_10_spice_divider');
    expect(row).toBeDefined();
    expect(row!.extras).toContain('intent_10_spice_divider.cir');
    // and the .cir.json ARTIFACT stayed a kind, not an extra
    expect(row!.kinds).toContain('cir');
  });
});

describe('StaticStore census discovery (census.json manifest convention)', () => {
  it('uses the manifest when present — identical census, no listing needed', async () => {
    requests.length = 0;
    const census = await new StaticStore(`${base}/manifest`).census();
    assertMatchesGoldens(census);
    expect(census).toEqual(await new StaticStore(`${base}/auto`).census());
    expect(requests).toContain('/manifest/census.json');
  });

  it('falls back to the autoindex when the manifest is not JSON', async () => {
    const census = await new StaticStore(`${base}/badmanifest`).census();
    assertMatchesGoldens(census);
  });

  it('falls back to the autoindex when the manifest has the wrong shape', async () => {
    const census = await new StaticStore(`${base}/wrongshape`).census();
    assertMatchesGoldens(census);
  });

  it('throws a descriptive error when neither discovery path works', async () => {
    const store = new StaticStore(`${base}/nothing-here`);
    await expect(store.census()).rejects.toThrow(/census\.json/);
    await expect(store.census()).rejects.toThrow(/autoindex/);
    await expect(store.census()).rejects.toThrow(/nothing-here/);
  });
});

describe('StaticStore load/raw over the real goldens', () => {
  it('raw returns the exact bytes; load returns their JSON.parse', async () => {
    const store = new StaticStore(`${base}/auto`);
    const name = artifactFilename('intent_01_sensor_node', 'l1');
    const bytes = readFileSync(join(GOLDENS_DIR, name), 'utf8');
    await expect(store.raw('intent_01_sensor_node', 'l1')).resolves.toBe(bytes);
    await expect(store.load('intent_01_sensor_node', 'l1')).resolves.toEqual(JSON.parse(bytes));
  });

  it('an absent artifact rejects loudly (absence is data, not a default)', async () => {
    const store = new StaticStore(`${base}/auto`);
    // intent_03_addr_collision is one of the L1-only stems: l2 was never emitted.
    await expect(store.load('intent_03_addr_collision', 'l2')).rejects.toThrow(/404/);
    await expect(store.raw('intent_03_addr_collision', 'l2')).rejects.toThrow(
      /intent_03_addr_collision\.l2\.json/,
    );
  });
});

describe('StaticStore cache busting (reload paths)', () => {
  it('cacheBust:true appends a unique query param to every request', async () => {
    requests.length = 0;
    const store = new StaticStore(`${base}/auto`, { cacheBust: true });
    const census = await store.census();
    assertMatchesGoldens(census);
    await store.raw('intent_01_sensor_node', 'l1');
    const mine = requests.filter((u) => u.startsWith('/auto'));
    expect(mine.length).toBeGreaterThanOrEqual(3); // census.json probe + listing + raw
    for (const u of mine) expect(u).toMatch(/[?&]wyred_bust=/);
    expect(new Set(mine).size).toBe(mine.length); // unique per request
  });

  it('without the option, requests carry no busting param', async () => {
    requests.length = 0;
    await new StaticStore(`${base}/auto`).census();
    const mine = requests.filter((u) => u.startsWith('/auto'));
    expect(mine.length).toBeGreaterThan(0);
    for (const u of mine) expect(u).not.toMatch(/wyred_bust/);
  });
});

describe('StaticStore with an injected fetch (no network)', () => {
  const listingHtml = autoindexHtml([
    'a.l1.json',
    'sp ace.l1.json', // exercises href percent-decoding
    'a.cir',
  ])
    // entries an autoindex may also contain — none are files here:
    .replace(
      '</ul>',
      '<li><a href="sub/">sub/</a></li>' +
        '<li><a href="../">parent</a></li>' +
        '<li><a href="?C=M;O=A">sort</a></li>' +
        '<li><a href="http://elsewhere.example/x.l1.json">absolute</a></li></ul>',
    );

  it('census works through a fake fetch and skips dir/parent/query/absolute hrefs', async () => {
    const fetched: string[] = [];
    const store = new StaticStore('http://fake.example/tree/', {
      fetch: (url) => {
        fetched.push(url);
        if (url.endsWith('/census.json')) {
          return Promise.resolve({ ok: false, status: 404, text: () => Promise.resolve('no') });
        }
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(listingHtml) });
      },
    });
    await expect(store.census()).resolves.toEqual([
      { stem: 'a', kinds: ['l1'], extras: ['a.cir'] },
      { stem: 'sp ace', kinds: ['l1'], extras: [] },
    ]);
    // trailing slash on baseUrl normalized away; manifest probed first
    expect(fetched).toEqual(['http://fake.example/tree/census.json', 'http://fake.example/tree/']);
  });
});

describe('exported parse helpers', () => {
  it('parseCensusManifest accepts {files:[…]} and rejects other shapes', () => {
    expect(parseCensusManifest('{"files": ["a.l1.json"]}')).toEqual(['a.l1.json']);
    expect(() => parseCensusManifest('not json')).toThrow(/not valid JSON/);
    expect(() => parseCensusManifest('["a.l1.json"]')).toThrow(/shape/);
    expect(() => parseCensusManifest('{"files": "a.l1.json"}')).toThrow(/array/);
    expect(() => parseCensusManifest('{"files": [1]}')).toThrow(/array/);
  });

  it('parseAutoindexHtml rejects documents that are not listings', () => {
    expect(() => parseAutoindexHtml('{"json": "not html"}')).toThrow(/autoindex/);
    // …but an EMPTY python-style listing is a valid empty directory.
    expect(parseAutoindexHtml(autoindexHtml([]))).toEqual([]);
  });
});
