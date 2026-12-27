import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../index.js';

function createMockContext(options = {}) {
  const cwd = options.cwd || 'C:/work';
  const sessionId = options.sessionId || 's1';
  const sessionIds = Array.isArray(options.sessionIds) && options.sessionIds.length > 0 ? options.sessionIds : [sessionId];
  const sessions = new Map(sessionIds.map((id, index) => [id, {
    id,
    title: index === 0 ? (options.title || '测试会话') : `${options.title || '测试会话'} ${index + 1}`,
    cwd,
  }]));
  const archived = new Set(options.archived || []);
  const workspace = {
    id: 'ws1',
    title: '默认工作区',
    defaultEnvironmentId: 'env1',
    sessionIds: [...sessionIds],
    getSessionHeaders: () => [...sessions.values()],
  };
  const cacheDeletes = [];
  const resumeDeletes = [];
  const routes = new Map();
  const disposers = [];
  const handlers = new Map();
  const ctx = {
    workspaceRegistry: {
      list: () => [workspace],
      get: (id) => (id === 'ws1' ? workspace : undefined),
      resolveBySession: (id) => (sessions.has(id) ? workspace : undefined),
      environments: { mainDirectory: () => cwd },
      async archiveSession(id) { if (!sessions.has(id)) throw new Error('missing session'); archived.add(id); },
      async unarchiveSession(id) { archived.delete(id); },
      async deleteSession(id) {
        if (!sessions.has(id)) throw new Error('missing session');
        sessions.delete(id);
        archived.delete(id);
        workspace.sessionIds = workspace.sessionIds.filter((item) => item !== id);
        return [id];
      },
    },
    sessionQuery: {
      async readTitle(id) { return sessions.has(id) ? { title: sessions.get(id).title } : undefined; },
      async readSession(id) {
        if (!sessions.has(id)) throw new Error('missing session');
        return { session: { id, cwd: sessions.get(id).cwd }, events: options.eventsBySession?.[id] ?? options.events ?? [] };
      },
      async listSessions() {
        return [...sessions.values()].map((item) => ({ header: { id: item.id, cwd: item.cwd }, live: true, persisted: true }));
      },
    },
    storageDomain: {
      get(name) {
        if (name === 'workspace') return { global: { get: () => ({ archivedSessionIds: [...archived] }) } };
        if (name === 'session_projcache') return { table: () => ({ async delete(id) { cacheDeletes.push(id); return true; } }) };
        if (name === 'session_auto_resume') return { table: () => ({ async delete(id) { resumeDeletes.push(id); return true; } }) };
        return undefined;
      },
    },
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route.fetch);
          return () => { routes.delete(route.path); };
        },
      },
    },
    get(name) { return name === 'workspaceChanges' ? options.workspaceChanges : undefined; },
    on(event, handler) { handlers.set(event, handler); },
    effect(fn) { const disposer = fn(); if (typeof disposer === 'function') disposers.push(disposer); },
    logger: { warn() {} },
    routes,
    handlers,
    archived,
    cacheDeletes,
    resumeDeletes,
    async dispose() { for (const disposer of disposers.reverse()) await disposer(); },
  };
  return ctx;
}

async function call(ctx, route, body = {}) {
  const handler = ctx.routes.get(`/api/archive-cleanup/${route}`);
  assert.ok(handler, `route ${route} should be registered`);
  const response = await handler(new Request(`http://localhost/api/archive-cleanup/${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));
  return response.json();
}

test('host archives, updates policy, prepares and deletes without work files', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-host-'));
  const ctx = createMockContext();
  try {
    await apply(ctx, { dshHome: dir });
    const archived = await call(ctx, 'archive', { sessionId: 's1', policy: { retentionDays: 7, filesCreated: false } });
    assert.equal(archived.ok, true);
    assert.equal(archived.policy.retentionDays, 7);
    assert.equal(archived.policy.filesCreated, false);
    assert.equal(ctx.archived.has('s1'), true);

    const state = await call(ctx, 'state');
    assert.equal(state.ok, true);
    assert.equal(state.sessions.length, 1);
    assert.equal(state.sessions[0].policy.retentionDays, 7);

    const updated = await call(ctx, 'policy', { sessionId: 's1', policy: { retentionDays: 30, filesCreated: true }, resetTimer: true });
    assert.equal(updated.ok, true);
    assert.equal(updated.policy.retentionDays, 30);

    const plan = await call(ctx, 'prepare-delete', { sessionId: 's1' });
    assert.equal(plan.ok, true);
    assert.deepEqual(plan.files, []);
    assert.deepEqual(plan.defaultSelected, []);

    const deleted = await call(ctx, 'delete', { sessionId: 's1', deleteConversation: true, files: [] });
    assert.equal(deleted.ok, true);
    assert.deepEqual(deleted.deletedSessionIds, ['s1']);
    assert.equal(deleted.residue.projectionCache.deleted, 1);
    assert.equal(deleted.residue.autoResume.deleted, 1);
    assert.deepEqual(ctx.cacheDeletes, ['s1']);
    assert.deepEqual(ctx.resumeDeletes, ['s1']);
    assert.equal(ctx.archived.has('s1'), false);

    const after = await call(ctx, 'state');
    assert.equal(after.sessions.length, 0);
  } finally {
    await ctx.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('built-in archive receives the default cleanup policy', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-default-'));
  const ctx = createMockContext();
  try {
    await apply(ctx, { dshHome: dir });
    ctx.archived.add('s1');
    const handler = ctx.handlers.get('workspace/session-archived');
    assert.equal(typeof handler, 'function');
    handler({ sessionId: 's1' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const state = await call(ctx, 'state');
    assert.equal(state.sessions.length, 1);
    assert.equal(state.sessions[0].policy.retentionDays, 30);
    assert.equal(state.sessions[0].policy.conversation, true);
    assert.equal(state.sessions[0].policy.filesCreated, true);
  } finally {
    await ctx.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('workspace-change evidence marks created files and lists them in the workspace browser', async () => {
  const workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-work-'));
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-home-'));
  const filePath = path.join(workspaceDir, 'out.txt');
  await fs.writeFile(filePath, 'hello', 'utf8');
  const ctx = createMockContext({
    cwd: workspaceDir,
    workspaceChanges: {
      summary: () => ({ cwd: workspaceDir, files: [{ path: 'out.txt' }] }),
      diff: async () => ({ kind: 'text', before: false, after: true }),
    },
  });
  try {
    await apply(ctx, { dshHome: homeDir });
    const archived = await call(ctx, 'archive', { sessionId: 's1', policy: { retentionDays: 30 } });
    assert.equal(archived.ok, true);
    const onEvent = ctx.handlers.get('session/event');
    onEvent({ id: 's1', header: { cwd: workspaceDir } }, { type: 'workspace/changes', seq: 1 });
    await new Promise((resolve) => setTimeout(resolve, 40));

    const plan = await call(ctx, 'prepare-delete', { sessionId: 's1' });
    assert.equal(plan.ok, true);
    assert.equal(plan.files.length, 1);
    assert.equal(plan.files[0].category, 'created');
    assert.equal(plan.files[0].safe, true);
    assert.ok(plan.defaultSelected.includes(filePath));

    const browser = await call(ctx, 'workspace-files', { workspaceId: 'ws1' });
    assert.equal(browser.ok, true);
    const listed = browser.files.find((file) => file.relative === 'out.txt');
    assert.ok(listed);
    assert.deepEqual(listed.sessionRefs, ['s1']);
  } finally {
    await ctx.dispose();
    await fs.rm(workspaceDir, { recursive: true, force: true });
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('historical tool paths are listed as uncertain and never selected by default', async () => {
  const workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-hist-'));
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-home-'));
  await fs.writeFile(path.join(workspaceDir, 'old.txt'), 'old', 'utf8');
  const ctx = createMockContext({
    cwd: workspaceDir,
    events: [{ type: 'tool/call', data: { name: 'write', arguments: JSON.stringify({ path: 'old.txt' }) } }],
  });
  try {
    await apply(ctx, { dshHome: homeDir });
    await call(ctx, 'archive', { sessionId: 's1', policy: { retentionDays: 30 } });
    const plan = await call(ctx, 'prepare-delete', { sessionId: 's1' });
    assert.equal(plan.ok, true);
    assert.equal(plan.files.length, 1);
    assert.equal(plan.files[0].category, 'unknown');
    assert.deepEqual(plan.defaultSelected, []);
    assert.ok(plan.warnings.some((warning) => warning.includes('来源不确定')));
  } finally {
    await ctx.dispose();
    await fs.rm(workspaceDir, { recursive: true, force: true });
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('delete refuses a file outside the session working directory before touching the recycle bin', async () => {
  const workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-outside-'));
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-home-'));
  const outside = path.join(path.dirname(workspaceDir), `outside-ac-test-${Date.now()}.txt`);
  await fs.writeFile(outside, 'outside', 'utf8');
  const ctx = createMockContext({
    cwd: workspaceDir,
    events: [{ type: 'tool/call', data: { name: 'write', arguments: JSON.stringify({ path: `../${path.basename(outside)}` }) } }],
  });
  try {
    await apply(ctx, { dshHome: homeDir });
    await call(ctx, 'archive', { sessionId: 's1', policy: { retentionDays: 30 } });
    const plan = await call(ctx, 'prepare-delete', { sessionId: 's1' });
    assert.equal(plan.ok, true);
    assert.equal(plan.files.length, 1);
    assert.equal(plan.files[0].outsideRoot, true);
    assert.equal(plan.files[0].safe, false);
    assert.deepEqual(plan.defaultSelected, []);
    const rejected = await call(ctx, 'delete', {
      sessionId: 's1',
      deleteConversation: true,
      files: [{ path: outside, mtimeMs: plan.files[0].mtimeMs, size: plan.files[0].size }],
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error.code, 'UNSAFE_FILE');
    assert.equal(ctx.archived.has('s1'), true);
    assert.equal((await fs.stat(outside)).isFile(), true);
  } finally {
    await ctx.dispose();
    await fs.rm(outside, { force: true });
    await fs.rm(workspaceDir, { recursive: true, force: true });
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('an expired policy is processed by the startup catch-up timer', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-due-'));
  const ctx = createMockContext({ archived: ['s1'] });
  try {
    const { StateStore } = await import('../src/state.js');
    const { createPolicyRecord } = await import('../src/lib.js');
    const store = new StateStore(path.join(homeDir, 'state', 'archive-cleanup', 'state.json'));
    const old = createPolicyRecord({ retentionDays: 30, filesCreated: false }, Date.now() - 31 * 24 * 60 * 60 * 1000);
    await store.mutate((state) => {
      state.policies.s1 = { ...old, title: '测试会话', workspaceTitle: '默认工作区', workspaceId: 'ws1', cwd: 'C:/work' };
    });
    await apply(ctx, { dshHome: homeDir, initialCheckDelayMs: 10, checkIntervalMs: 60_000 });
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(ctx.archived.has('s1'), false);
    assert.deepEqual(ctx.cacheDeletes, ['s1']);
    assert.deepEqual(ctx.resumeDeletes, ['s1']);
  } finally {
    await ctx.dispose();
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('updating a policy keeps archived display metadata when the workspace no longer resolves', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-meta-'));
  const ctx = createMockContext();
  try {
    await apply(ctx, { dshHome: dir });
    const archived = await call(ctx, 'archive', { sessionId: 's1', policy: { retentionDays: 30 } });
    assert.equal(archived.ok, true);
    assert.equal(archived.policy.workspaceTitle, '默认工作区');
    assert.equal(archived.policy.workspaceId, 'ws1');
    assert.equal(archived.policy.cwd, 'C:/work');

    // Archived sessions can no longer be found through the live workspace index.
    ctx.workspaceRegistry.resolveBySession = () => undefined;
    ctx.workspaceRegistry.resolveByPath = async () => undefined;

    const updated = await call(ctx, 'policy', { sessionId: 's1', policy: { retentionDays: 30, filesCreated: false }, resetTimer: false });
    assert.equal(updated.ok, true);
    assert.equal(updated.policy.filesCreated, false);
    assert.equal(updated.policy.workspaceTitle, '默认工作区');
    assert.equal(updated.policy.workspaceId, 'ws1');
    assert.equal(updated.policy.cwd, 'C:/work');
    assert.equal(updated.policy.title, '测试会话');
  } finally {
    await ctx.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('batch delete removes several archived sessions and leaves unselected ones', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-batch-'));
  const ctx = createMockContext({ sessionIds: ['s1', 's2', 's3'] });
  try {
    await apply(ctx, { dshHome: dir });
    for (const id of ['s1', 's2', 's3']) {
      await call(ctx, 'archive', { sessionId: id, policy: { retentionDays: 30 } });
    }
    const prepared = await call(ctx, 'prepare-batch-delete', { sessionIds: ['s1', 's2'] });
    assert.equal(prepared.ok, true);
    assert.deepEqual(prepared.sessions.map((plan) => plan.sessionId), ['s1', 's2']);

    const result = await call(ctx, 'batch-delete', {
      deleteConversation: true,
      items: [
        { sessionId: 's1', files: [] },
        { sessionId: 's2', files: [] },
      ],
    });
    assert.equal(result.ok, true);
    assert.equal(result.deletedCount, 2);
    assert.equal(result.failedCount, 0);
    assert.deepEqual(result.deleted.map((item) => item.sessionId), ['s1', 's2']);
    assert.equal(ctx.archived.has('s1'), false);
    assert.equal(ctx.archived.has('s2'), false);
    assert.equal(ctx.archived.has('s3'), true);
    assert.deepEqual(ctx.cacheDeletes, ['s1', 's2']);
    assert.deepEqual(ctx.resumeDeletes, ['s1', 's2']);
    const after = await call(ctx, 'state');
    assert.deepEqual(after.sessions.map((session) => session.sessionId), ['s3']);
  } finally {
    await ctx.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('batch delete validates all files before removing any session', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-batch-guard-'));
  const ctx = createMockContext({ sessionIds: ['s1', 's2'] });
  try {
    await apply(ctx, { dshHome: dir });
    await call(ctx, 'archive', { sessionId: 's1', policy: { retentionDays: 30 } });
    await call(ctx, 'archive', { sessionId: 's2', policy: { retentionDays: 30 } });
    const rejected = await call(ctx, 'batch-delete', {
      deleteConversation: true,
      items: [
        { sessionId: 's1', files: [{ path: 'C:/work/not-in-plan.txt' }] },
        { sessionId: 's2', files: [] },
      ],
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error.code, 'FILE_NOT_IN_PLAN');
    assert.equal(ctx.archived.has('s1'), true);
    assert.equal(ctx.archived.has('s2'), true);
    assert.deepEqual(ctx.cacheDeletes, []);
  } finally {
    await ctx.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('batch delete reports a failed session and continues with the rest', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-batch-partial-'));
  const ctx = createMockContext({ sessionIds: ['s1', 's2'] });
  try {
    await apply(ctx, { dshHome: dir });
    await call(ctx, 'archive', { sessionId: 's1', policy: { retentionDays: 30 } });
    await call(ctx, 'archive', { sessionId: 's2', policy: { retentionDays: 30 } });
    const originalDelete = ctx.workspaceRegistry.deleteSession;
    ctx.workspaceRegistry.deleteSession = async (id) => {
      if (id === 's1') throw new Error('模拟删除失败');
      return originalDelete(id);
    };

    const result = await call(ctx, 'batch-delete', {
      deleteConversation: true,
      items: [
        { sessionId: 's1', files: [] },
        { sessionId: 's2', files: [] },
      ],
    });
    assert.equal(result.ok, true);
    assert.equal(result.deletedCount, 1);
    assert.equal(result.failedCount, 1);
    assert.deepEqual(result.deleted.map((item) => item.sessionId), ['s2']);
    assert.equal(result.failed[0].sessionId, 's1');
    assert.equal(result.failed[0].code, 'SESSION_DELETE_FAILED');
    assert.equal(ctx.archived.has('s1'), true);
    assert.equal(ctx.archived.has('s2'), false);
  } finally {
    await ctx.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('deleting a conversation recycles only attachments not referenced by remaining sessions', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-attachment-delete-'));
  const A = '1'.repeat(64);
  const B = '2'.repeat(64);
  const objectsDir = path.join(homeDir, 'attachments', 'v1', 'objects');
  const cacheDir = path.join(homeDir, 'cache', 'attachments', 'request-images', 'aa');
  for (const digest of [A, B]) {
    await fs.mkdir(path.join(objectsDir, digest.slice(0, 2)), { recursive: true });
    await fs.writeFile(path.join(objectsDir, digest.slice(0, 2), digest), digest);
  }
  await fs.mkdir(cacheDir, { recursive: true });
  const cacheFile = path.join(cacheDir, 'cached-image');
  await fs.writeFile(cacheFile, 'cache-bytes');
  const imageEvent = (digest) => [{
    type: 'user/message',
    data: { content: [{ type: 'image', attachment: { attachmentId: `sha256:${digest}` } }] },
  }];
  const ctx = createMockContext({
    sessionIds: ['s1', 's2'],
    eventsBySession: { s1: imageEvent(A), s2: imageEvent(B) },
  });
  try {
    await apply(ctx, { dshHome: homeDir });
    await call(ctx, 'archive', { sessionId: 's1', policy: { retentionDays: 30 } });
    await call(ctx, 'archive', { sessionId: 's2', policy: { retentionDays: 30 } });
    const deleted = await call(ctx, 'delete', { sessionId: 's1', deleteConversation: true, files: [] });
    assert.equal(deleted.ok, true);
    assert.equal(deleted.residue.attachments.skipped, false);
    assert.equal(deleted.residue.attachments.objects, 1);
    assert.deepEqual(deleted.residue.attachments.removedDigests, [A]);
    assert.equal(deleted.residue.attachments.requestCacheFiles, 1);
    await assert.rejects(fs.access(path.join(objectsDir, A.slice(0, 2), A)));
    await fs.access(path.join(objectsDir, B.slice(0, 2), B));
    await assert.rejects(fs.access(cacheFile));
  } finally {
    await ctx.dispose();
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('batch delete recycles attachments of all deleted sessions and keeps remaining references', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-attachment-batch-'));
  const A = '3'.repeat(64);
  const B = '4'.repeat(64);
  const C = '5'.repeat(64);
  const objectsDir = path.join(homeDir, 'attachments', 'v1', 'objects');
  for (const digest of [A, B, C]) {
    await fs.mkdir(path.join(objectsDir, digest.slice(0, 2)), { recursive: true });
    await fs.writeFile(path.join(objectsDir, digest.slice(0, 2), digest), digest);
  }
  const imageEvent = (digest) => [{
    type: 'user/message',
    data: { content: [{ type: 'image', attachment: { attachmentId: `sha256:${digest}` } }] },
  }];
  const ctx = createMockContext({
    sessionIds: ['s1', 's2', 's3'],
    eventsBySession: { s1: imageEvent(A), s2: imageEvent(B), s3: imageEvent(C) },
  });
  try {
    await apply(ctx, { dshHome: homeDir });
    for (const id of ['s1', 's2', 's3']) {
      await call(ctx, 'archive', { sessionId: id, policy: { retentionDays: 30 } });
    }
    const result = await call(ctx, 'batch-delete', {
      deleteConversation: true,
      items: [{ sessionId: 's1', files: [] }, { sessionId: 's2', files: [] }],
    });
    assert.equal(result.ok, true);
    assert.equal(result.deletedCount, 2);
    assert.equal(result.attachments.objects, 2);
    assert.deepEqual(result.attachments.removedDigests.sort(), [A, B].sort());
    await assert.rejects(fs.access(path.join(objectsDir, A.slice(0, 2), A)));
    await assert.rejects(fs.access(path.join(objectsDir, B.slice(0, 2), B)));
    await fs.access(path.join(objectsDir, C.slice(0, 2), C));
  } finally {
    await ctx.dispose();
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('manual attachment scan and cleanup follow the reference count and age grace', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ac-attachment-scan-'));
  const Old = '6'.repeat(64);
  const Recent = '7'.repeat(64);
  const Referenced = '8'.repeat(64);
  const objectsDir = path.join(homeDir, 'attachments', 'v1', 'objects');
  const now = Date.now();
  for (const [digest, ageMs] of [[Old, 2 * 60 * 60 * 1000], [Recent, 0], [Referenced, 2 * 60 * 60 * 1000]]) {
    await fs.mkdir(path.join(objectsDir, digest.slice(0, 2)), { recursive: true });
    const file = path.join(objectsDir, digest.slice(0, 2), digest);
    await fs.writeFile(file, digest);
    if (ageMs > 0) await fs.utimes(file, new Date(now - ageMs), new Date(now - ageMs));
  }
  const cacheDir = path.join(homeDir, 'cache', 'attachments', 'request-images', 'bb');
  await fs.mkdir(cacheDir, { recursive: true });
  const cacheFile = path.join(cacheDir, 'entry');
  await fs.writeFile(cacheFile, 'cache');
  const imageEvent = (digest) => [{
    type: 'user/message',
    data: { content: [{ type: 'image', attachment: { attachmentId: `sha256:${digest}` } }] },
  }];
  const ctx = createMockContext({ sessionIds: ['s1'], eventsBySession: { s1: imageEvent(Referenced) } });
  try {
    await apply(ctx, { dshHome: homeDir });
    const scan = await call(ctx, 'attachments-scan', { minAgeMinutes: 10 });
    assert.equal(scan.ok, true);
    assert.equal(scan.supported, true);
    assert.equal(scan.images.totalCount, 3);
    assert.equal(scan.images.unreferencedCount, 2);
    assert.equal(scan.images.eligibleCount, 1);
    assert.equal(scan.images.recentCount, 1);
    assert.equal(scan.requestCache.files, 1);

    const cleaned = await call(ctx, 'attachments-cleanup', { minAgeMinutes: 10 });
    assert.equal(cleaned.ok, true);
    assert.equal(cleaned.deleted.objects, 1);
    assert.deepEqual(cleaned.deleted.removedDigests, [Old]);
    assert.equal(cleaned.deleted.requestCacheFiles, 1);
    await assert.rejects(fs.access(path.join(objectsDir, Old.slice(0, 2), Old)));
    await fs.access(path.join(objectsDir, Recent.slice(0, 2), Recent));
    await fs.access(path.join(objectsDir, Referenced.slice(0, 2), Referenced));
    await assert.rejects(fs.access(cacheFile));
  } finally {
    await ctx.dispose();
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});
