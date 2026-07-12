import { useGrip } from '@owebeeone/grip-react';
import {
  WYRED_PICKER_ERROR,
  WYRED_PICKER_ERROR_TAP,
  WYRED_PICKER_URL,
  WYRED_PICKER_URL_TAP,
} from '../tabTaps';
import { WYRED_SET_TAP } from '../grips';
import { addDirectoryTree, addStaticTree } from '../censusOps';
import { wyredStoreTap } from '../rootTaps';
import { directoryPicker, isPickerCancel } from './fsAccess';

// The set picker (GrythWyredUiDesignPlan step 1.4 / §3.5b): the census
// window's EMPTY STATE, its in-window "add tree" affordance, and — the same
// component — the standalone host's full-bleed pre-desktop boot surface
// (Phase 1.5). All writes go through tap handles: the Wyred.Set atom for
// tree refs, the store tap's setDirectoryHandle for the runtime-only
// directory handles (handles never serialize — §3.2; directory trees are
// "local only" and badged as such from day one).
export function SetPicker({ variant }: { variant: 'empty' | 'inline' }) {
  const setTap = useGrip(WYRED_SET_TAP);
  const url = useGrip(WYRED_PICKER_URL) ?? '';
  const urlTap = useGrip(WYRED_PICKER_URL_TAP);
  const error = useGrip(WYRED_PICKER_ERROR) ?? '';
  const errorTap = useGrip(WYRED_PICKER_ERROR_TAP);
  const picker = directoryPicker();

  // Writes go through setTap.update() (never a render-closure read + set):
  // the reducer computes against the LIVE set, so a concurrent writer — a
  // second census window's picker, the full-bleed picker, or an agent on
  // Wyred.Set.Tap — is never clobbered (CodingRules: closure reads drop a
  // gesture's final state; here the async pick makes it a real race).
  const addUrlTree = () => {
    if (!setTap) return;
    // Read the draft from the handle, not the render closure: grip drips are
    // queued, so a submit firing right after the last keystroke would see a
    // stale closure value (CodingRules: gesture handlers read via handles).
    const current = urlTap?.get() ?? url;
    let failure: string | null = null;
    setTap.update((prev) => {
      const out = addStaticTree(prev, current);
      if (!out.ok) {
        failure = out.error;
        return prev;
      }
      return out.set;
    });
    if (failure !== null) {
      errorTap?.set(failure);
      return;
    }
    errorTap?.set('');
    urlTap?.set('');
  };

  // Gesture-scoped: showDirectoryPicker() is invoked synchronously inside the
  // click's async handler (user activation). The handle is registered with the
  // store tap INSIDE the update reducer, before the new tree ref is published,
  // so the tree never flashes the missing-handle error — and because the
  // reducer runs against the live set, a tree added during the (seconds-long)
  // picker dialog is not dropped.
  const addDirectory = () => {
    if (!picker || !setTap) return;
    void (async () => {
      let handle;
      try {
        handle = await picker();
      } catch (err) {
        if (!isPickerCancel(err)) {
          errorTap?.set(`directory pick failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        return;
      }
      setTap.update((prev) => {
        const { set: next, name } = addDirectoryTree(prev, handle.name);
        wyredStoreTap.setDirectoryHandle(name, handle);
        return next;
      });
      errorTap?.set('');
    })();
  };

  return (
    <div className={`wyred-picker wyred-picker-${variant}`}>
      {variant === 'empty' && (
        <div className="wyred-picker-lede">
          <h2>wyred census</h2>
          <p>
            The design set has no trees. Point it at an emitted artifact tree
            — a served out/ directory (e.g. <code>python3 -m http.server</code>)
            or a local directory.
          </p>
        </div>
      )}
      <form
        className="wyred-picker-row"
        onSubmit={(e) => {
          e.preventDefault();
          addUrlTree();
        }}
      >
        <input
          type="text"
          className="wyred-picker-url"
          placeholder="http://localhost:8000"
          value={url}
          onChange={(e) => urlTap?.set(e.target.value)}
        />
        <button type="submit" disabled={!setTap}>
          Add tree
        </button>
      </form>
      <div className="wyred-picker-row">
        <button type="button" onClick={addDirectory} disabled={!picker || !setTap}>
          Open directory…
        </button>
        <span className="wyred-badge-local" title="Directory handles never serialize — a directory tree lives on this client only (§3.2)">
          local only
        </span>
        {!picker && (
          <span className="wyred-picker-note">
            this browser has no File System Access API (Chromium-only) — use a URL tree instead
          </span>
        )}
      </div>
      {error !== '' && <div className="wyred-picker-error">{error}</div>}
    </div>
  );
}
