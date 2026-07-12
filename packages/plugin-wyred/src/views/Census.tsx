import { createAtomValueTap, useGrip, useKeyedChildContext, type GripContext } from '@owebeeone/grip-react';
import { DESKTOP_OPEN_TOOL } from '@grythjs/plugin-api';
import { KINDS, type DesignSet, type Kind, type SetCensusEntry, type TreeRef } from '@wyredjs/artifacts';
import {
  WYRED_ART,
  WYRED_CENSUS,
  WYRED_DEST_STEM,
  WYRED_SET,
  WYRED_SET_RELOAD,
  WYRED_SET_STATUS,
} from '../grips';
import type { TreeStatus, WyredCensus } from '../artifactState';
import { censusCounts, matrixCells, treeLabel } from '../censusOps';
import { wyredStoreTap } from '../rootTaps';
import { directoryPicker, isPickerCancel } from './fsAccess';
import { SetPicker } from './SetPicker';

type ReadyCensus = Extract<WyredCensus, { status: 'ready' }>;

// The census window (wyred.census, GrythWyredUiDesignPlan step 1.4): the
// home surface. Empty set -> the set picker; otherwise the stems x kinds
// matrix over the set-wide census union. THE FENCE: every cell renders what
// the census/validator REPORTED — presence, validity verdicts, collisions —
// never a recomputation; absence is a blank cell, loudly headered.
export function Census() {
  const set = useGrip(WYRED_SET) ?? { trees: [] };
  const census = useGrip(WYRED_CENSUS);

  if (set.trees.length === 0) {
    return (
      <div className="wyred-census wyred-census-empty">
        <SetPicker variant="empty" />
      </div>
    );
  }
  return (
    <div className="wyred-census">
      <TreeStatusBar set={set} />
      {census?.status === 'ready' ? (
        <>
          {census.collisions.length > 0 && <CollisionBanner collisions={census.collisions} />}
          <CensusMatrix census={census} set={set} />
        </>
      ) : (
        <div className="wyred-census-loading">censusing the set…</div>
      )}
      <details className="wyred-addtree">
        <summary>Add tree…</summary>
        <SetPicker variant="inline" />
      </details>
    </div>
  );
}

// Per-tree status line: load state + watch liveness from Wyred.Set.Status
// (aligned by index with Wyred.Set's trees), the "local only" badge on
// directory trees, a re-pick healer for directory trees that lost their
// runtime handle, and the manual-reload escape hatch (Wyred.Set.Reload).
function TreeStatusBar({ set }: { set: DesignSet }) {
  const statuses = useGrip(WYRED_SET_STATUS) ?? [];
  const reload = useGrip(WYRED_SET_RELOAD);
  return (
    <div className="wyred-trees">
      <div className="wyred-trees-rows">
        {set.trees.map((ref, i) => (
          <TreeRow key={i} treeRef={ref} status={statuses[i]} />
        ))}
      </div>
      <button
        type="button"
        className="wyred-reload"
        title="Drop the cache and re-fetch every tree (the manual escape hatch)"
        onClick={() => reload?.()}
        disabled={!reload}
      >
        Reload
      </button>
    </div>
  );
}

function TreeRow({ treeRef, status }: { treeRef: TreeRef; status: TreeStatus | undefined }) {
  const st = status?.status ?? 'idle';
  const picker = directoryPicker();
  const repick = () => {
    if (!picker || treeRef.kind !== 'directory') return;
    void (async () => {
      let handle;
      try {
        handle = await picker();
      } catch (err) {
        if (!isPickerCancel(err)) console.warn('wyred: directory re-pick failed', err);
        return;
      }
      // Heal in place: same tree name, fresh runtime handle (§3.2 — handles
      // never serialize, so a directory tree can only be re-picked, never
      // restored).
      wyredStoreTap.setDirectoryHandle(treeRef.name, handle);
    })();
  };
  return (
    <div className="wyred-tree-row">
      <span className={`wyred-tree-status is-${st}`}>{st}</span>
      <span className="wyred-tree-label" title={treeLabel(treeRef)}>
        {treeLabel(treeRef)}
      </span>
      {treeRef.kind === 'directory' && (
        <span className="wyred-badge-local" title="Directory handles never serialize — this tree lives on this client only (§3.2)">
          local only
        </span>
      )}
      {status?.watchLive && (
        <span className="wyred-watch" title="watch/poll loop live — emit runs show up within a tick">
          ● watching
        </span>
      )}
      {status?.error !== undefined && <span className="wyred-tree-error">{status.error}</span>}
      {treeRef.kind === 'directory' && st === 'error' && picker && (
        <button type="button" className="wyred-repick" onClick={repick}>
          Re-pick…
        </button>
      )}
    </div>
  );
}

// Cross-tree stem collisions are a LOUD census error (excluded from the
// matrix entirely — never a silent pick).
function CollisionBanner({ collisions }: { collisions: string[] }) {
  return (
    <div className="wyred-collisions" role="alert">
      <strong>STEM COLLISION</strong> — present in more than one tree, excluded from the census
      (stems must resolve set-wide): {collisions.join(', ')}
    </div>
  );
}

function CensusMatrix({ census, set }: { census: ReadyCensus; set: DesignSet }) {
  const multiTree = set.trees.length > 1;
  const counts = censusCounts(census.sets);
  return (
    <div className="wyred-matrix-wrap">
      <div className="wyred-matrix-summary">
        {counts.stems} stems · {counts.partial} partial
        <span className="wyred-matrix-asof"> · census as of {census.loadedAt}</span>
      </div>
      {census.sets.length === 0 ? (
        <div className="wyred-census-none">
          The census found no artifact sets in the tree{set.trees.length === 1 ? '' : 's'} —
          no <code>&lt;stem&gt;.&lt;kind&gt;.json</code> files. Absence is data.
        </div>
      ) : (
        <div className="wyred-matrix-scroll">
          <table className="wyred-matrix">
            <thead>
              <tr>
                <th className="wyred-col-stem">stem</th>
                {multiTree && <th className="wyred-col-tree">tree</th>}
                {KINDS.map((k) => (
                  <th key={k} className="wyred-col-kind">
                    {k}
                  </th>
                ))}
                <th className="wyred-col-extras">extras</th>
              </tr>
            </thead>
            <tbody>
              {census.sets.map((entry) => (
                <CensusRow
                  key={entry.stem}
                  entry={entry}
                  treeColumn={multiTree}
                  tree={set.trees[entry.treeIndex]}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// One stem row. The row mounts a KEYED child grip context carrying a
// Wyred.Dest.Stem atom — the destination the store tap resolves the
// per-kind art grips against (the destinationParamGrips pattern), so cell
// validity is read straight from the grips the tap publishes.
function CensusRow({
  entry,
  treeColumn,
  tree,
}: {
  entry: SetCensusEntry;
  treeColumn: boolean;
  tree: TreeRef | undefined;
}) {
  const ctx = useKeyedChildContext(`wyred.census.stem:${entry.stem}`, {
    init: (c) => {
      c.registerTap(createAtomValueTap(WYRED_DEST_STEM, { initial: entry.stem }));
    },
  });
  return (
    <tr className="wyred-row">
      <th scope="row" className="wyred-stem">
        {entry.stem}
      </th>
      {treeColumn && (
        <td className="wyred-tree-cell">
          {tree !== undefined ? (
            <>
              {treeLabel(tree)}
              {tree.kind === 'directory' && <span className="wyred-badge-local">local only</span>}
            </>
          ) : (
            `tree #${entry.treeIndex}?` // census/set skew — honest, not guessed
          )}
        </td>
      )}
      {matrixCells(entry).map(({ kind, present }) =>
        present ? (
          <PresentCell key={kind} ctx={ctx} stem={entry.stem} kind={kind} />
        ) : (
          <td key={kind} className="wyred-cell wyred-cell-absent" title={`${entry.stem}.${kind}.json — absent (never emitted)`} />
        ),
      )}
      <td className="wyred-extras" title={entry.extras.join('\n')}>
        {entry.extras.join(' ')}
      </td>
    </tr>
  );
}

// One present cell: validity straight from the per-kind art grip resolved
// in the row's destination context. INVALID (and censused-but-unreadable)
// cells are the loud ones — clicking opens the raw view via the shell's
// Desktop.OpenTool link surface. Valid cells do nothing yet (Phase 2 adds
// the view pivots).
function PresentCell({ ctx, stem, kind }: { ctx: GripContext; stem: string; kind: Kind }) {
  const art = useGrip(WYRED_ART[kind], ctx);
  const openTool = useGrip(DESKTOP_OPEN_TOOL);
  const status = art?.status ?? 'loading';
  const file = `${stem}.${kind}.json`;

  if (status === 'ok') {
    return (
      <td className="wyred-cell wyred-cell-ok" title={`${file} — present, schema-valid`}>
        ●
      </td>
    );
  }
  if (status === 'loading') {
    return (
      <td className="wyred-cell wyred-cell-loading" title={`${file} — loading`}>
        …
      </td>
    );
  }
  // 'invalid' — bytes failed JSON.parse or schema validation; 'absent' here
  // means censused but UNREADABLE (the load failure rides art.errors).
  const label = status === 'invalid' ? 'INVALID' : 'UNREADABLE';
  const detail = art?.errors?.map((e) => `${e.path} ${e.message}`).join('\n') ?? '';
  return (
    <td className={`wyred-cell wyred-cell-bad is-${status}`}>
      <button
        type="button"
        className="wyred-cell-bad-btn"
        title={`${file} — ${label}\n${detail}\n(click for the raw view)`}
        onClick={() => openTool?.({ toolId: 'wyred.raw', params: { stem, kind } })}
      >
        ✕
      </button>
    </td>
  );
}
