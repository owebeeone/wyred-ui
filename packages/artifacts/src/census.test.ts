// Census parsing — pure-function tests (synthetic listings) plus a sanity
// pass over the real goldens tree listing via node:fs. Counts are always
// computed from the listing, never hardcoded (house rule).
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KINDS, isKind } from './kinds';
import { artifactFilename, censusFromListing, parseArtifactFilename } from './store';

const GOLDENS_DIR = fileURLToPath(
  new URL('../../../../wyred-contract/goldens/ga019', import.meta.url),
);

describe('parseArtifactFilename', () => {
  it('parses <stem>.<kind>.json for every contract kind', () => {
    for (const kind of KINDS) {
      expect(parseArtifactFilename(artifactFilename('foo', kind))).toEqual({ stem: 'foo', kind });
    }
  });

  it('parses from the RIGHT — stems may contain dots', () => {
    expect(parseArtifactFilename('a.b.l1.json')).toEqual({ stem: 'a.b', kind: 'l1' });
    expect(parseArtifactFilename('watchy_v1.rev.2.pinmap.json')).toEqual({
      stem: 'watchy_v1.rev.2',
      kind: 'pinmap',
    });
    // 'cir' is a kind; the .cir.json artifact parses, the bare .cir does not.
    expect(parseArtifactFilename('intent_10_spice_divider.cir.json')).toEqual({
      stem: 'intent_10_spice_divider',
      kind: 'cir',
    });
  });

  it('rejects non-artifact names', () => {
    expect(parseArtifactFilename('intent_10_spice_divider.cir')).toBeNull(); // no .json
    expect(parseArtifactFilename('foo.json')).toBeNull(); // no kind segment
    expect(parseArtifactFilename('l1.json')).toBeNull(); // kind with empty stem
    expect(parseArtifactFilename('foo.notes.json')).toBeNull(); // 'notes' not a kind
    expect(parseArtifactFilename('foo.l1.json.bak')).toBeNull(); // does not end in json
    expect(parseArtifactFilename('.l1.json')).toBeNull(); // empty stem
    expect(parseArtifactFilename('foo.L1.json')).toBeNull(); // case-sensitive
    expect(parseArtifactFilename('census.json')).toBeNull(); // the manifest is not an artifact
    expect(parseArtifactFilename('')).toBeNull();
  });
});

describe('censusFromListing (synthetic)', () => {
  it('groups kinds by stem, deduped, in canonical KINDS order', () => {
    const census = censusFromListing([
      'b.records.json',
      'a.l2.json',
      'a.l1.json',
      'a.l1.json', // duplicate listing entry
      'a.alloc.json',
    ]);
    expect(census).toEqual([
      { stem: 'a', kinds: ['l1', 'l2', 'alloc'], extras: [] },
      { stem: 'b', kinds: ['records'], extras: [] },
    ]);
  });

  it('records non-artifact stem-prefixed siblings as extras; ignores the rest', () => {
    const census = censusFromListing([
      'a.l1.json',
      'a.cir', // non-JSON sibling -> extra
      'a.net', // non-JSON sibling -> extra
      'a.notes.json', // .json but not an artifact kind -> extra
      'README.md', // matches no stem -> ignored
      'unrelated.png', // matches no stem -> ignored
      'a', // no dot after stem -> ignored
    ]);
    expect(census).toEqual([
      { stem: 'a', kinds: ['l1'], extras: ['a.cir', 'a.net', 'a.notes.json'] },
    ]);
  });

  it('attributes extras to the LONGEST matching stem when stems nest', () => {
    const census = censusFromListing([
      'watchy.l1.json',
      'watchy.draft.l1.json', // stem 'watchy.draft' (dots in stems)
      'watchy.draft.png', // prefix of both stems -> longest wins
      'watchy.step', // only 'watchy' matches
    ]);
    expect(census).toEqual([
      { stem: 'watchy', kinds: ['l1'], extras: ['watchy.step'] },
      { stem: 'watchy.draft', kinds: ['l1'], extras: ['watchy.draft.png'] },
    ]);
  });

  it('returns [] for an empty listing', () => {
    expect(censusFromListing([])).toEqual([]);
  });
});

describe('censusFromListing over the real goldens listing (node:fs)', () => {
  const names = readdirSync(GOLDENS_DIR, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => d.name);

  it('the goldens tree is present and non-trivial (these tests require it)', () => {
    expect(names.length).toBeGreaterThan(0);
  });

  it('accounts for every artifact file, with stems/kinds derived from the listing', () => {
    // Independent right-parse of the listing, in test terms.
    const expectedKindFiles = names.filter((n) => {
      if (!n.endsWith('.json')) return false;
      const segs = n.slice(0, -'.json'.length).split('.');
      return segs.length >= 2 && segs.slice(0, -1).join('.') !== '' && isKind(segs[segs.length - 1]);
    });

    const census = censusFromListing(names);
    const gotFiles = census.flatMap((s) => s.kinds.map((k) => artifactFilename(s.stem, k)));
    expect(gotFiles.sort()).toEqual([...expectedKindFiles].sort());
    // Counts come from the listing, never hardcoded.
    expect(census.reduce((n, s) => n + s.kinds.length, 0)).toBe(expectedKindFiles.length);
  });

  it('every extra is a real listed file prefixed by its stem, and never an artifact', () => {
    for (const s of censusFromListing(names)) {
      for (const extra of s.extras) {
        expect(names).toContain(extra);
        expect(extra.startsWith(s.stem + '.')).toBe(true);
        expect(parseArtifactFilename(extra)).toBeNull();
      }
    }
  });
});
