// Per-tab tap seeds (ToolDef.tabTaps) + the picker's draft grips.
// House pattern (plugin-vm): form drafts live in the CHROME-HELD tab
// context so two windows draft independently and drafts survive
// unmount/remount; a tab's Wyred.Dest.* atoms seed from its opening LINK
// params so tabs rehydrate after reload and Desktop.RetargetTab can
// re-point a window at another stem.

import { createAtomValueTap, type AtomTapHandle, type Tap } from '@owebeeone/grip-react';
import { defineGrip } from '@grythjs/plugin-api';
import { isKind, type Kind } from '@wyredjs/artifacts';
import {
  WYRED_DEST_KIND,
  WYRED_DEST_KIND_TAP,
  WYRED_DEST_STEM,
  WYRED_DEST_STEM_TAP,
} from './grips';

// ---------------------------------------------------------------------------
// Set-picker draft grips.
// Scope: INSTANCE (this client, never replicated) — a per-window form draft
// when seeded via censusTabTaps; index.ts additionally registers one
// root-level pair as the fallback for the FULL-BLEED picker (§3.5b: the
// same component serves as the standalone host's pre-desktop boot surface,
// where no tab context exists). Nearest provider wins, so in-window drafts
// shadow the root pair.
// ---------------------------------------------------------------------------

export const WYRED_PICKER_URL = defineGrip<string>('Wyred.Picker.Url', '');
export const WYRED_PICKER_URL_TAP = defineGrip<AtomTapHandle<string>>('Wyred.Picker.Url.Tap');
export const WYRED_PICKER_ERROR = defineGrip<string>('Wyred.Picker.Error', '');
export const WYRED_PICKER_ERROR_TAP = defineGrip<AtomTapHandle<string>>('Wyred.Picker.Error.Tap');

/** Fresh picker-draft atom taps — one set per registration site (the census
 * tab context, or the plugin root for the full-bleed picker). */
export function createPickerDraftTaps(): Tap[] {
  return [
    createAtomValueTap(WYRED_PICKER_URL, { initial: '', handleGrip: WYRED_PICKER_URL_TAP }),
    createAtomValueTap(WYRED_PICKER_ERROR, { initial: '', handleGrip: WYRED_PICKER_ERROR_TAP }),
  ];
}

/** wyred.census per-tab seeds: the set-picker draft. */
export function censusTabTaps(): Tap[] {
  return createPickerDraftTaps();
}

/** wyred.raw per-tab seeds: Wyred.Dest.Stem + Wyred.Dest.Kind from the
 * opening link's `{stem, kind}` params. Bad/missing params seed loud
 * emptiness (the raw view renders an explicit no-destination state), never
 * a fabricated destination. */
export function rawTabTaps(_tabId: string, params?: Record<string, unknown>): Tap[] {
  const stem = typeof params?.stem === 'string' ? params.stem : '';
  const kindParam = params?.kind;
  const kind: Kind | undefined = isKind(kindParam) ? kindParam : undefined;
  return [
    createAtomValueTap(WYRED_DEST_STEM, { initial: stem, handleGrip: WYRED_DEST_STEM_TAP }),
    createAtomValueTap(WYRED_DEST_KIND, { initial: kind, handleGrip: WYRED_DEST_KIND_TAP }),
  ];
}
