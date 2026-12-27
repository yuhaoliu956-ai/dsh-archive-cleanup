import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('client bundle registers the expected sidebar, page, menu and overlay slots', async () => {
  const packageJson = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(packageJson.engines.dsh, '^0.4.0-rc.1');
  assert.equal(packageJson.dsh.client.platform, 'web');

  let captured;
  globalThis.window = {
    __ModuleLoader__: {
      load(definition) {
        captured = definition;
      },
    },
  };
  await import('../client.js');
  assert.equal(captured?.id, 'dsh-archive-cleanup');

  const fakeReact = {
    createElement: (...args) => args,
    useState: (value) => [value, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
  };
  const plugin = captured.factory((name) => {
    assert.equal(name, 'react');
    return fakeReact;
  });
  assert.deepEqual(plugin.inject, ['slots']);

  const registrations = [];
  const ctx = {
    get() { return undefined; },
    slots: {
      inject(key, callback) {
        callback();
        return () => {};
      },
      register(meta, component) {
        registrations.push({ meta, component });
        return () => {};
      },
    },
  };
  plugin.apply(ctx);
  const panel = registrations.find((item) => item.meta.name === 'sidebar.panellist');
  const main = registrations.find((item) => item.meta.name === 'main');
  const trailing = registrations.find((item) => item.meta.name === 'sidebar.panellist.trailing');
  const menu = registrations.find((item) => item.meta.name === 'sidebar.workspaces.session.menu.item');
  const overlay = registrations.find((item) => item.meta.name === 'shell.overlay');
  assert.ok(panel);
  assert.equal(panel.meta.id, 'archive-cleanup');
  assert.equal(panel.meta.order, 5);
  assert.equal(panel.meta.label(), '归档与清理');
  assert.ok(main);
  assert.equal(main.meta.key, 'archive-cleanup');
  assert.ok(trailing);
  assert.equal(trailing.meta.id, 'archive-cleanup');
  assert.ok(menu);
  assert.equal(menu.meta.id, 'archive-cleanup-session-menu');
  assert.ok(overlay);
  assert.equal(overlay.meta.id, 'archive-cleanup-overlay');
});
