import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StateStore, addLedgerFiles, emptyState, removeLedgerFiles } from '../src/state.js';

test('state store survives reload and removes ledger files', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-state-'));
  try {
    const file = path.join(dir, 'state.json');
    const store = new StateStore(file);
    await store.mutate((state) => {
      state.policies.s1 = { retentionDays: 7, conversation: true, filesCreated: true, filesModified: false, filesUnknown: false, forks: false, archivedAt: 1000, expiresAt: 2000, legacy: false, autoDone: false, title: 'T' };
      addLedgerFiles(state, 's1', [{ path: 'C:/work/a.txt', created: true, modified: false, deleted: false, evidence: 'workspace-changes', updatedAt: 1 }]);
      addLedgerFiles(state, 's1', [{ path: 'C:/work/b.txt', created: null, modified: null, deleted: false, evidence: 'tool-log', updatedAt: 2 }]);
    });
    const second = new StateStore(file);
    await second.load();
    assert.equal(second.state.policies.s1.retentionDays, 7);
    assert.equal(Object.keys(second.state.ledger.s1.files).length, 2);
    const removed = await second.mutate((state) => removeLedgerFiles(state, 's1', ['C:/work/a.txt']));
    assert.equal(removed, 1);
    assert.equal(Object.keys(second.state.ledger.s1.files).length, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('corrupt state is backed up and replaced with an empty state', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-corrupt-'));
  try {
    const file = path.join(dir, 'state.json');
    await fs.writeFile(file, '{not-json', 'utf8');
    const store = new StateStore(file);
    await store.load();
    assert.deepEqual(store.state, emptyState());
    const files = await fs.readdir(dir);
    assert.equal(files.some((name) => name.startsWith('state.json.corrupt.')), true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
