import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  createPolicyRecord,
  defaultSelectedPaths,
  extractPathsFromToolCall,
  extractToolPathsFromEvents,
  isDue,
  isLikelyTempFile,
  isSafeFileCandidate,
  isSubPath,
  normalizePolicy,
  normalizePolicyRecord,
  normalizeRetentionDays,
  pathsFromPatch,
  resolveSummaryPath,
} from '../src/lib.js';

test('retention options are 7 and 30 days', () => {
  assert.equal(normalizeRetentionDays(7), 7);
  assert.equal(normalizeRetentionDays('30'), 30);
  assert.equal(normalizeRetentionDays(1), 30);
  assert.equal(normalizeRetentionDays(undefined), 30);
});

test('default policy cleans conversation and newly created files only', () => {
  const policy = normalizePolicy({});
  assert.equal(policy.conversation, true);
  assert.equal(policy.filesCreated, true);
  assert.equal(policy.filesModified, false);
  assert.equal(policy.filesUnknown, false);
  assert.equal(policy.forks, false);
});

test('expiry is computed from archive time', () => {
  const now = 1_000_000;
  const record = createPolicyRecord({ retentionDays: 7 }, now);
  assert.equal(record.expiresAt, now + 7 * 24 * 60 * 60 * 1000);
  assert.equal(isDue(record, now + 7 * 24 * 60 * 60 * 1000), true);
  assert.equal(isDue(record, now + 7 * 24 * 60 * 60 * 1000 - 1), false);
  assert.equal(isDue({ ...record, legacy: true }, now + 100 * 24 * 60 * 60 * 1000), false);
});

test('legacy records stay manual', () => {
  const record = normalizePolicyRecord({ retentionDays: 30, archivedAt: null, expiresAt: null, legacy: true });
  assert.equal(record.legacy, true);
  assert.equal(record.expiresAt, null);
});

test('path safety rejects the workspace root and paths outside it', () => {
  const root = path.resolve('C:/work/default-workspace');
  assert.equal(isSafeFileCandidate(root, path.join(root, 'report.md')), true);
  assert.equal(isSafeFileCandidate(root, root), false);
  assert.equal(isSubPath(root, root), false);
  assert.equal(isSafeFileCandidate(root, path.resolve(root, '..', 'outside.txt')), false);
  assert.equal(isSafeFileCandidate(root, path.resolve(root, 'sub', '..', '..', 'outside.txt')), false);
});

test('default selection never includes modified, unknown, shared or outside files', () => {
  const files = [
    { path: 'created.txt', created: true, modified: false, exists: true, safe: true, shared: false, outsideRoot: false },
    { path: 'modified.txt', created: false, modified: true, exists: true, safe: true, shared: false, outsideRoot: false },
    { path: 'unknown.txt', created: null, modified: null, exists: true, safe: true, shared: false, outsideRoot: false },
    { path: 'shared.txt', created: true, modified: false, exists: true, safe: true, shared: true, outsideRoot: false },
    { path: 'outside.txt', created: true, modified: false, exists: true, safe: false, shared: false, outsideRoot: true },
  ];
  const selected = defaultSelectedPaths(files, { filesCreated: true, filesModified: true, filesUnknown: true });
  assert.deepEqual(selected, ['created.txt', 'modified.txt', 'unknown.txt']);
});

test('patch and tool-call paths are extracted', () => {
  const patch = [
    '*** Begin Patch',
    '*** Add File: scripts/temp.py',
    'print(1)',
    '*** Update File: report.md',
    '*** Move to: archive/report.md',
    '*** End Patch',
  ].join('\n');
  assert.deepEqual(pathsFromPatch(patch), ['scripts/temp.py', 'report.md', 'archive/report.md']);
  assert.deepEqual(extractPathsFromToolCall('write', JSON.stringify({ path: 'a.txt' })), [{ path: 'a.txt', tool: 'write' }]);
  assert.deepEqual(extractPathsFromToolCall('str_replace_editor', JSON.stringify({ command: 'str_replace', path: 'b.py' })), [{ path: 'b.py', tool: 'str_replace_editor' }]);
  assert.deepEqual(extractPathsFromToolCall('read', JSON.stringify({ path: 'c.txt' })), []);
  const events = [
    { type: 'tool/call', data: { name: 'edit', arguments: JSON.stringify({ file_path: 'd.md' }) } },
    { type: 'tool/call', data: { name: 'apply_patch', arguments: JSON.stringify({ patch }) } },
  ];
  assert.deepEqual(extractToolPathsFromEvents(events).map((item) => item.path), ['d.md', 'scripts/temp.py', 'report.md', 'archive/report.md']);
});

test('summary paths and temporary-file hints', () => {
  assert.equal(resolveSummaryPath('C:/work', 'out/a.txt'), path.resolve('C:/work', 'out/a.txt'));
  assert.equal(resolveSummaryPath('C:/work', 'C:/other/a.txt'), path.normalize('C:/other/a.txt'));
  assert.equal(isLikelyTempFile('C:/work/cordis.patch.yml.bak-2026-12-24'), true);
  assert.equal(isLikelyTempFile('C:/work/report.md'), false);
});
