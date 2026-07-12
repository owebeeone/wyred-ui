// Pure census-shaping helpers (step 1.4). Synthetic census data throughout —
// these functions are pure over their inputs; the goldens-backed behavior is
// covered end to end by taps.test.ts.

import { describe, expect, it } from 'vitest';
import { KINDS, type DesignSet, type SetCensusEntry, type TreeRef } from '@wyredjs/artifacts';
import {
  addDirectoryTree,
  addStaticTree,
  censusCounts,
  matrixCells,
  treeLabel,
  uniqueDirectoryTreeName,
} from './censusOps';

const entry = (stem: string, kinds: SetCensusEntry['kinds'], extras: string[] = []): SetCensusEntry => ({
  stem,
  treeIndex: 0,
  kinds,
  extras,
});

describe('matrixCells', () => {
  it('emits one cell per contract kind, in KINDS order, presence honest', () => {
    const cells = matrixCells(entry('board_a', ['l1', 'pinmap']));
    expect(cells.map((c) => c.kind)).toEqual([...KINDS]);
    for (const c of cells) {
      expect(c.present).toBe(c.kind === 'l1' || c.kind === 'pinmap');
    }
  });

  it('a full row is all-present, an empty row all-absent', () => {
    expect(matrixCells(entry('full', [...KINDS])).every((c) => c.present)).toBe(true);
    expect(matrixCells(entry('none', [])).some((c) => c.present)).toBe(false);
  });
});

describe('censusCounts', () => {
  it('counts stems and partial rows (a partial row lacks at least one kind)', () => {
    const sets = [entry('full', [...KINDS]), entry('l1_only', ['l1']), entry('none', [])];
    expect(censusCounts(sets)).toEqual({ stems: 3, partial: 2 });
    expect(censusCounts([])).toEqual({ stems: 0, partial: 0 });
  });
});

describe('treeLabel', () => {
  it('labels static trees by URL and directory trees by runtime name', () => {
    expect(treeLabel({ kind: 'static', baseUrl: 'http://localhost:8000' })).toBe('http://localhost:8000');
    expect(treeLabel({ kind: 'directory', name: 'out' })).toBe('out');
  });
});

describe('addStaticTree', () => {
  const empty: DesignSet = { trees: [] };

  it('appends a trimmed http(s) tree without mutating the input set', () => {
    const out = addStaticTree(empty, '  http://localhost:8000  ');
    expect(out).toEqual({
      ok: true,
      set: { trees: [{ kind: 'static', baseUrl: 'http://localhost:8000' }] },
    });
    expect(empty.trees).toEqual([]); // never mutated
  });

  it('preserves existing trees and the set name', () => {
    const set: DesignSet = { name: 'bench', trees: [{ kind: 'directory', name: 'out' }] };
    const out = addStaticTree(set, 'https://goldens.example/ga019');
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error('unreachable');
    expect(out.set.name).toBe('bench');
    expect(out.set.trees).toHaveLength(2);
    expect(out.set.trees[0]).toEqual({ kind: 'directory', name: 'out' });
  });

  it('rejects empty input, non-URLs, non-http(s) schemes, and duplicates — with reasons', () => {
    expect(addStaticTree(empty, '   ')).toMatchObject({ ok: false });
    expect(addStaticTree(empty, 'localhost:8000')).toMatchObject({ ok: false }); // parses, but scheme "localhost:"
    expect(addStaticTree(empty, 'not a url')).toMatchObject({ ok: false });
    expect(addStaticTree(empty, 'file:///out')).toMatchObject({ ok: false });
    const withTree: DesignSet = { trees: [{ kind: 'static', baseUrl: 'http://localhost:8000' }] };
    const dup = addStaticTree(withTree, 'http://localhost:8000');
    expect(dup.ok).toBe(false);
    if (dup.ok) throw new Error('unreachable');
    expect(dup.error).toContain('http://localhost:8000');
  });
});

describe('uniqueDirectoryTreeName / addDirectoryTree', () => {
  const trees: TreeRef[] = [
    { kind: 'directory', name: 'out' },
    { kind: 'directory', name: 'out (2)' },
    // a STATIC tree never blocks a directory name
    { kind: 'static', baseUrl: 'http://localhost:8000' },
  ];

  it('keeps a free name, suffixes a taken one, and defaults blank names', () => {
    expect(uniqueDirectoryTreeName(trees, 'fresh')).toBe('fresh');
    expect(uniqueDirectoryTreeName(trees, 'out')).toBe('out (3)');
    expect(uniqueDirectoryTreeName([], '   ')).toBe('directory');
  });

  it('addDirectoryTree appends under the unique name and returns it', () => {
    const set: DesignSet = { trees };
    const out = addDirectoryTree(set, 'out');
    expect(out.name).toBe('out (3)');
    expect(out.set.trees).toHaveLength(4);
    expect(out.set.trees[3]).toEqual({ kind: 'directory', name: 'out (3)' });
    expect(set.trees).toHaveLength(3); // never mutated
  });
});
