import { GripProvider } from '@owebeeone/grip-react';
import ReactDOM from 'react-dom/client';
import { grok, main, DESKTOP_OPEN_TOOL } from '@grythjs/plugin-api';
import { registerAllTaps } from './taps';
// the wyred plugin self-registers on module init (the gryth plugin
// contract); ordering vs registerAllTaps is free — the registry tap
// registers idempotently on first use
import '@wyredjs/plugin-wyred';
import App from './App';

// The standalone wyred host: gryth-ui/src/bootstrap.tsx minus startGlade()
// (GrythWyredUiDesignPlan §3.5b host 2) — offline, no server, no glade.

registerAllTaps();

// First boot: open the census window — its empty-state set picker is the
// pre-desktop boot surface (§3.5b). The Desktop.OpenTool intent is resolved
// through the graph the same way the launcher resolves it (a consumer in
// the presentation context; subscribing is what connects the tap), and
// invoked exactly once when the value arrives — delivery may be synchronous
// or ride the task queue, so both paths are covered.
const openToolDrip = grok.mainPresentationContext.getOrCreateConsumer(DESKTOP_OPEN_TOOL);
let censusOpened = false;
const openCensusOnce = () => {
  const openTool = openToolDrip.get();
  if (censusOpened || !openTool) return;
  censusOpened = true;
  openTool({ toolId: 'wyred.census' });
};
openToolDrip.subscribe(openCensusOnce);
openCensusOnce();

const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(
  <GripProvider grok={grok} context={main}>
    <App />
  </GripProvider>,
);
