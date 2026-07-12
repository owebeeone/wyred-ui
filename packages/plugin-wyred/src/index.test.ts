import { describe, it, expect } from 'vitest';
import type { Grip } from '@owebeeone/grip-react';
import { grok, PluginRegistryTap, PLUGIN_REGISTRY, pluginFrom, allTools } from '@grythjs/plugin-api';
import { WYRED_DEST_KIND, WYRED_DEST_STEM, WYRED_PLUGIN } from './grips';
import { WYRED_PICKER_URL, WYRED_PICKER_URL_TAP } from './tabTaps';
import './index';

// The composition root registers the registry tap in a real host; tests do
// it here (same as plugin-api's own registry.test.ts).
grok.registerTap(PluginRegistryTap);

const consume = grok.mainPresentationContext;
function drip<T>(grip: Grip<T>) {
  const d = consume.getOrCreateConsumer(grip);
  d.subscribe(() => {});
  return d;
}

describe('plugin-wyred registration (GrythWyredUiDesignPlan 1.4)', () => {
  it('registers Wyred.Plugin with the census + raw tools on import', async () => {
    const d = drip(PLUGIN_REGISTRY);
    await expect.poll(() => pluginFrom(d.get(), WYRED_PLUGIN)?.tools?.['wyred.census']?.label)
      .toBe('Wyred Census');
    const tools = pluginFrom(d.get(), WYRED_PLUGIN)!.tools!;
    expect(tools['wyred.census']!.role).toBe('explorer');
    expect(tools['wyred.census']!.windowComponent).toBeTypeOf('function');
    expect(tools['wyred.raw']!.label).toBe('Wyred Raw');
    expect(tools['wyred.raw']!.role).toBe('stage');
    expect(tools['wyred.raw']!.windowComponent).toBeTypeOf('function');
  });

  it('is visible through the chrome resolution surface (allTools)', async () => {
    const d = drip(PLUGIN_REGISTRY);
    await expect.poll(() => 'wyred.census' in allTools(d.get())).toBe(true);
    expect('wyred.raw' in allTools(d.get())).toBe(true);
  });

  it("wyred.raw tabTaps seed the tab's Wyred.Dest.Stem/Kind from the link params", async () => {
    const d = drip(PLUGIN_REGISTRY);
    await expect.poll(() => allTools(d.get())['wyred.raw']?.tabTaps).toBeDefined();
    const def = allTools(d.get())['wyred.raw']!;

    // The shell's tab context, in miniature (tabContexts.ts): a child
    // context holding the taps tabTaps() returned for the opening link.
    const ctx = consume.createChild();
    for (const tap of def.tabTaps!('tab-raw-1', { stem: 'watchy_v1_reva', kind: 'pinmap' })) {
      ctx.registerTap(tap);
    }
    const stem = ctx.getOrCreateConsumer(WYRED_DEST_STEM);
    stem.subscribe(() => {});
    const kind = ctx.getOrCreateConsumer(WYRED_DEST_KIND);
    kind.subscribe(() => {});
    await expect.poll(() => stem.get()).toBe('watchy_v1_reva');
    await expect.poll(() => kind.get()).toBe('pinmap');
  });

  it('wyred.raw tabTaps seed loud emptiness from bad params — never a fabricated destination', async () => {
    const d = drip(PLUGIN_REGISTRY);
    await expect.poll(() => allTools(d.get())['wyred.raw']?.tabTaps).toBeDefined();
    const def = allTools(d.get())['wyred.raw']!;

    const ctx = consume.createChild();
    for (const tap of def.tabTaps!('tab-raw-2', { stem: 42, kind: 'not-a-kind' })) {
      ctx.registerTap(tap);
    }
    const stem = ctx.getOrCreateConsumer(WYRED_DEST_STEM);
    stem.subscribe(() => {});
    const kind = ctx.getOrCreateConsumer(WYRED_DEST_KIND);
    kind.subscribe(() => {});
    await expect.poll(() => stem.get()).toBe('');
    expect(kind.get()).toBeUndefined();
  });

  it('wyred.census tabTaps seed a per-window picker draft (writable through its handle)', async () => {
    const d = drip(PLUGIN_REGISTRY);
    await expect.poll(() => allTools(d.get())['wyred.census']?.tabTaps).toBeDefined();
    const def = allTools(d.get())['wyred.census']!;

    const ctx = consume.createChild();
    for (const tap of def.tabTaps!('tab-census-1')) ctx.registerTap(tap);
    const url = ctx.getOrCreateConsumer(WYRED_PICKER_URL);
    url.subscribe(() => {});
    const handle = ctx.getOrCreateConsumer(WYRED_PICKER_URL_TAP);
    handle.subscribe(() => {});
    await expect.poll(() => handle.get()).toBeDefined();
    handle.get()!.set('http://localhost:8000');
    await expect.poll(() => url.get()).toBe('http://localhost:8000');
  });
});
