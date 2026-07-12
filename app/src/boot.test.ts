import { describe, it, expect } from 'vitest';
import type { Grip } from '@owebeeone/grip-react';
import { grok, PLUGIN_REGISTRY, allTools, DESKTOP_OPEN_TOOL } from '@grythjs/plugin-api';
import { DESKTOP_WINDOWS } from '@grythjs/desktop';
import { registerAllTaps } from './taps';
// importing IS registering (the gryth plugin contract) — same composition
// bootstrap.tsx performs, minus the DOM render
import '@wyredjs/plugin-wyred';

// Headless boot smoke for the standalone host (GrythWyredUiDesignPlan step
// 1.5), mirroring gryth-ui/src/seam.test.ts: consumers read grips through
// the graph without knowing the producer; subscribing is what connects the
// tap (resolution is lazy until the first subscriber).
registerAllTaps();
const consume = grok.mainPresentationContext;

function drip<T>(grip: Grip<T>) {
  const d = consume.getOrCreateConsumer(grip);
  d.subscribe(() => {});
  return d;
}

describe('standalone wyred host boot (step 1.5)', () => {
  it('the app composition serves wyred.census through the chrome resolution surface', async () => {
    const d = drip(PLUGIN_REGISTRY);
    await expect.poll(() => 'wyred.census' in allTools(d.get())).toBe(true);
    expect('wyred.raw' in allTools(d.get())).toBe(true);
  });

  it('invoking Desktop.OpenTool opens the census window on the desktop', async () => {
    // the bootstrap auto-open path: resolve the intent through the graph,
    // invoke it once — the desktop document gains a wyred.census window
    const open = drip(DESKTOP_OPEN_TOOL);
    await expect.poll(() => open.get()).toBeDefined();
    open.get()!({ toolId: 'wyred.census' });
    const windows = drip(DESKTOP_WINDOWS);
    const hasFacet = (facet: string) =>
      windows.get()?.some((w) => w.tabs.some((t) => t.facet === facet));
    await expect.poll(() => hasFacet('wyred.census')).toBe(true);
    expect(hasFacet('welcome')).toBe(true); // first-run window intact
  });
});
