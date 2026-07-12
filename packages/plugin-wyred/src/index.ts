import { addEntry, grok } from '@grythjs/plugin-api';
import { WYRED_PLUGIN } from './grips';
import { WyredSetTap } from './storeTap';
import { wyredStoreTap } from './rootTaps';
import { censusTabTaps, createPickerDraftTaps, rawTabTaps } from './tabTaps';
import { Census } from './views/Census';
import { RawView } from './views/RawView';
import './wyred.css';

// @wyredjs/plugin-wyred — wyred review surfaces as gryth window tools
// (wyred-wz/dev-docs/GrythWyredUiDesignPlan.md). Importing this module IS
// registering (the gryth plugin contract). Fence: renders emitted artifacts
// only — never calls the wyred engine/harness, never derives, never runs.

// Root taps (registered once at the plugin root, §3.2): the Wyred.Set atom,
// the ONE WyredStoreTap over it (stores, cache, validation, watch/poll
// loop), and a root-level picker draft — the fallback provider for the
// FULL-BLEED set picker (§3.5b; census tabs shadow it with their own
// per-window drafts via censusTabTaps).
grok.registerTap(WyredSetTap);
grok.registerTap(wyredStoreTap);
for (const tap of createPickerDraftTaps()) grok.registerTap(tap);

// Phase 1.4: the real census matrix + raw view over the data layer.
// Phases 2-3 add netlist / pinmap / bom / locks / eco / intent.
addEntry(WYRED_PLUGIN, {
  tools: {
    'wyred.census': {
      label: 'Wyred Census',
      defaultSize: { w: 940, h: 540 },
      role: 'explorer',
      windowComponent: Census,
      tabTaps: censusTabTaps,
    },
    'wyred.raw': {
      label: 'Wyred Raw',
      defaultSize: { w: 680, h: 520 },
      role: 'stage',
      windowComponent: RawView,
      // link params {stem, kind} seed the tab's destination atoms
      tabTaps: rawTabTaps,
    },
  },
});
