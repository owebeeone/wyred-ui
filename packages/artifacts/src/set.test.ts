// Design-set union census (GrythWyredUiDesignPlan §3.2): stems resolve
// SET-WIDE; a stem in more than one tree is loud collision data, never a
// silent pick. Synthetic data throughout.
import { describe, expect, it } from 'vitest';
import { unionCensus, type TreeCensus, type TreeRef } from './set';
import type { ArtifactSet } from './store';

const staticTree = (n: number): TreeRef => ({ kind: 'static', baseUrl: `http://host/tree${n}` });
const dirTree = (name: string): TreeRef => ({ kind: 'directory', name });

const aSet = (stem: string, kinds: ArtifactSet['kinds'] = ['l1'], extras: string[] = []): ArtifactSet => ({
  stem,
  kinds,
  extras,
});

describe('unionCensus', () => {
  it('single tree is the degenerate case: everything treeIndex 0, no collisions', () => {
    const input: TreeCensus[] = [
      { tree: staticTree(0), sets: [aSet('b'), aSet('a', ['l1', 'l2'], ['a.cir'])] },
    ];
    expect(unionCensus(input)).toEqual({
      sets: [
        { stem: 'a', kinds: ['l1', 'l2'], extras: ['a.cir'], treeIndex: 0 },
        { stem: 'b', kinds: ['l1'], extras: [], treeIndex: 0 },
      ],
      collisions: [],
    });
  });

  it('tags each stem with the index of the ONE tree owning it', () => {
    const input: TreeCensus[] = [
      { tree: staticTree(0), sets: [aSet('dut_board')] },
      { tree: dirTree('harness'), sets: [aSet('pogo_harness', ['l1', 'pinmap'])] },
    ];
    const { sets, collisions } = unionCensus(input);
    expect(collisions).toEqual([]);
    expect(sets.find((s) => s.stem === 'dut_board')?.treeIndex).toBe(0);
    expect(sets.find((s) => s.stem === 'pogo_harness')?.treeIndex).toBe(1);
  });

  it('a stem in >1 tree goes to collisions and is EXCLUDED from sets (no silent pick)', () => {
    const input: TreeCensus[] = [
      { tree: staticTree(0), sets: [aSet('a'), aSet('shared', ['l1'])] },
      { tree: staticTree(1), sets: [aSet('shared', ['l1', 'l2']), aSet('c')] },
    ];
    const { sets, collisions } = unionCensus(input);
    expect(collisions).toEqual(['shared']);
    expect(sets.map((s) => s.stem)).toEqual(['a', 'c']);
    expect(sets.some((s) => s.stem === 'shared')).toBe(false);
  });

  it('a stem in three trees is a single collision entry; collisions sort by stem', () => {
    const trees = [staticTree(0), staticTree(1), dirTree('local')];
    const input: TreeCensus[] = trees.map((tree) => ({
      tree,
      sets: [aSet('zz_everywhere'), aSet('aa_everywhere')],
    }));
    expect(unionCensus(input)).toEqual({
      sets: [],
      collisions: ['aa_everywhere', 'zz_everywhere'],
    });
  });

  it('merges duplicate entries for a stem WITHIN one tree (kinds in KINDS order, extras sorted)', () => {
    const input: TreeCensus[] = [
      {
        tree: staticTree(0),
        sets: [aSet('a', ['l2'], ['a.net']), aSet('a', ['l1'], ['a.cir'])],
      },
    ];
    expect(unionCensus(input)).toEqual({
      sets: [{ stem: 'a', kinds: ['l1', 'l2'], extras: ['a.cir', 'a.net'], treeIndex: 0 }],
      collisions: [],
    });
  });

  it('empty input unions to an empty census', () => {
    expect(unionCensus([])).toEqual({ sets: [], collisions: [] });
    expect(unionCensus([{ tree: staticTree(0), sets: [] }])).toEqual({ sets: [], collisions: [] });
  });
});
