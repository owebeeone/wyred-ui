// The ONE WyredStoreTap instance for this plugin (GrythWyredUiDesignPlan
// §3.2: "registered once at the workspace level"). index.ts registers it at
// the plugin root; it lives in its own module (not index.ts) so gesture
// handlers in the views can reach setDirectoryHandle() without importing
// the registration module (no import cycle).
//
// Directory HANDLES are runtime-only tap state — the set picker's
// gesture-scoped showDirectoryPicker() hands the handle straight to this
// instance; the Wyred.Set atom carries only {kind:'directory', name}.

import { WyredStoreTap } from './storeTap';

export const wyredStoreTap = new WyredStoreTap();
