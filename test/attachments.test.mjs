import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AttachmentStore,
  collectAllAttachmentRefs,
  collectAttachmentDigests,
  collectDigestsFromEvents,
  collectTargetAttachmentRefs,
  digestFromAttachmentId,
} from '../src/attachments.js';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
const D = 'd'.repeat(64);

test('attachment ids are recognized and invalid values are ignored', () => {
  assert.equal(digestFromAttachmentId(`sha256:${A}`), A);
  assert.equal(digestFromAttachmentId(`SHA256:${A.toUpperCase()}`), A);
  assert.equal(digestFromAttachmentId(A), A);
  assert.equal(digestFromAttachmentId('sha256:../../etc/passwd'), '');
  assert.equal(digestFromAttachmentId('sha256:short'), '');
  assert.equal(digestFromAttachmentId(null), '');
  const set = collectAttachmentDigests({
    content: [
      { type: 'image', attachment: { attachmentId: `sha256:${A}` } },
      { type: 'file', attachment: { attachmentId: `sha256:${B}`, name: 'a.txt' } },
      { type: 'image', attachment: { attachmentId: `sha256:${A}` } },
      { type: 'image', attachment: { attachmentId: 'not-a-digest' } },
    ],
  });
  assert.deepEqual([...set].sort(), [A, B].sort());
});

test('target references include descendants and all-reference scans exclude deleted sessions', async () => {
  const logs = new Map([
    ['root', [{ type: 'user/message', data: { content: [{ type: 'image', attachment: { attachmentId: `sha256:${A}` } }] } }]],
    ['child', [{ type: 'tool/result', data: { message: { content: [{ type: 'file', attachment: { attachmentId: `sha256:${B}` } }] } } }]],
    ['other', [{ type: 'user/message', data: { content: [{ type: 'image', attachment: { attachmentId: `sha256:${C}` } }] } }]],
  ]);
  const records = [
    { header: { id: 'root' } },
    { header: { id: 'child', parentSession: 'root' } },
    { header: { id: 'other' } },
  ];
  const query = {
    listSessions: async () => records,
    readSession: async (id) => ({ events: logs.get(id) }),
  };
  const target = await collectTargetAttachmentRefs(query, ['root']);
  assert.deepEqual(target.targets.sort(), ['child', 'root']);
  assert.deepEqual([...target.digests].sort(), [A, B].sort());
  assert.deepEqual(target.failures, []);

  const all = await collectAllAttachmentRefs(query);
  assert.deepEqual([...all.digests].sort(), [A, B, C].sort());
  assert.equal(all.scanned, 3);
  assert.deepEqual(all.failures, []);

  const remaining = await collectAllAttachmentRefs(query, { excludeSessionIds: ['root', 'child'] });
  assert.deepEqual([...remaining.digests], [C]);
  assert.equal(remaining.scanned, 1);
});

test('session read failures are reported so callers can keep attachments', async () => {
  const query = {
    listSessions: async () => [{ header: { id: 'ok' } }, { header: { id: 'broken' } }],
    readSession: async (id) => {
      if (id === 'broken') throw new Error('read failed');
      return { events: [{ type: 'user/message', data: { content: [{ type: 'image', attachment: { attachmentId: `sha256:${A}` } }] } }] };
    },
  };
  const all = await collectAllAttachmentRefs(query);
  assert.equal(all.scanned, 1);
  assert.equal(all.failures.length, 1);
  assert.equal(all.failures[0].sessionId, 'broken');
  assert.deepEqual([...all.digests], [A]);
});

async function writeObject(root, digest, content, mtimeMs) {
  const dir = path.join(root, digest.slice(0, 2));
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, digest);
  await fs.writeFile(file, content);
  if (mtimeMs) await fs.utimes(file, new Date(mtimeMs), new Date(mtimeMs));
  return file;
}

test('attachment scan keeps referenced and recent files and cleanup removes only eligible orphans', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-attach-'));
  const store = new AttachmentStore(home);
  assert.equal(await store.isSupported(), false);
  try {
    const now = Date.now();
    const old = now - 2 * 60 * 60 * 1000;
    const images = path.join(home, 'attachments', 'v1', 'objects');
    const fileObjects = path.join(home, 'attachments', 'v1', 'file-objects');
    const fileRefs = path.join(home, 'attachments', 'v1', 'files');
    const cache = path.join(home, 'cache', 'attachments', 'request-images', 'aa');
    assert.equal(await store.isSupported(), false);
    await fs.mkdir(images, { recursive: true });
    assert.equal(await store.isSupported(), true);
    const oldUnreferenced = await writeObject(images, A, 'aaaaa', old);
    const recentUnreferenced = await writeObject(images, B, 'bbbbbb', now);
    const referenced = await writeObject(images, C, 'ccccccc', old);
    const fileObject = await writeObject(fileObjects, D, 'dddd', old);
    const refDir = path.join(fileRefs, D.slice(0, 2), D);
    await fs.mkdir(refDir, { recursive: true });
    const refFile = path.join(refDir, '报告.txt');
    await fs.writeFile(refFile, 'dddd');
    await fs.mkdir(cache, { recursive: true });
    const cacheFile = path.join(cache, 'cached');
    await fs.writeFile(cacheFile, '123456789');

    const scan = await store.scan(new Set([C]), { minAgeMs: 10 * 60 * 1000, now });
    assert.equal(scan.images.totalCount, 3);
    assert.equal(scan.images.unreferencedCount, 2);
    assert.equal(scan.images.eligibleCount, 1);
    assert.deepEqual(scan.images.eligibleDigests, [A]);
    assert.equal(scan.images.recentCount, 1);
    assert.equal(scan.images.recentBytes, 6);
    assert.equal(scan.fileObjects.unreferencedCount, 1);
    assert.equal(scan.fileObjects.eligibleCount, 1);
    assert.deepEqual(scan.fileObjects.eligibleDigests, [D]);
    assert.equal(scan.requestCache.files, 1);
    assert.equal(scan.requestCache.bytes, 9);

    const result = await store.deleteOrphans(scan);
    assert.deepEqual(result.removedDigests.sort(), [A, D].sort());
    assert.equal(result.objects, 2);
    assert.equal(result.bytes, 9);
    assert.equal(result.requestCacheFiles, 1);
    assert.equal(result.requestCacheBytes, 9);
    assert.deepEqual(result.failures, []);
    await assert.rejects(fs.access(oldUnreferenced));
    await fs.access(recentUnreferenced);
    await fs.access(referenced);
    await assert.rejects(fs.access(fileObject));
    await assert.rejects(fs.access(refFile));
    await assert.rejects(fs.access(cacheFile));

    // Automatic deletion cleanup uses the target list and ignores the age grace.
    const newRecent = await writeObject(images, B, 'bbbbbb', now);
    const other = await writeObject(images, 'e'.repeat(64), 'keep', old);
    const deleted = await store.deleteDigests([B], { clearRequestCache: true });
    assert.deepEqual(deleted.removedDigests, [B]);
    assert.equal(deleted.objects, 1);
    await assert.rejects(fs.access(newRecent));
    await fs.access(other);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
});
