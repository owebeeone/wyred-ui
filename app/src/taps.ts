import { createAtomValueTap } from '@owebeeone/grip-react';
import { grok, PluginRegistryTap, WORKSPACE_NAME } from '@grythjs/plugin-api';
import { registerDesktopTaps } from '@grythjs/desktop';

// App-level taps for the standalone wyred host (GrythWyredUiDesignPlan
// §3.5b host 2, step 1.5): the composition root's own providers. Mirrors
// gryth-ui/src/taps.ts — shell chrome taps live in @grythjs/desktop; no
// glade here (this host is offline by design, journeys §8).

// Doc-scope workspace provider — a local atom with *declared* doc intent,
// exactly how gryth-ui treats Doc.WorkspaceName today (no handle grip: the
// name is not writable through the graph in this host either).
export const WorkspaceNameTap = createAtomValueTap(WORKSPACE_NAME, {
  initial: 'wyred',
});

export function registerAllTaps() {
  // the registry tap lives in the context graph like every other tap;
  // entries added before it attaches publish on attach
  grok.registerTap(PluginRegistryTap);
  registerDesktopTaps(grok);
  grok.registerTap(WorkspaceNameTap);
}
