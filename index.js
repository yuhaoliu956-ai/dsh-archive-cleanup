import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  StateStore,
  addLedgerFiles,
  addNotice,
  removeLedgerFiles,
} from './src/state.js';
import * as L from './src/lib.js';
import { isRecycleBinSupported, moveFilesToRecycleBin } from './src/trash.js';
import {
  AttachmentStore,
  DEFAULT_ORPHAN_MIN_AGE_MINUTES,
  collectAllAttachmentRefs,
  collectTargetAttachmentRefs,
} from './src/attachments.js';

export const name = 'archive-cleanup';
export const inject = ['workspaceRegistry', 'sessionQuery', 'storageDomain', 'connection'];

const SUPPORTED_DSH = '^0.4.0-rc.1';
const MAX_WORKSPACE_FILES = 500;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.agents', 'dist', 'build', '.next', 'coverage']);

function fail(code, message, details, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.details = details;
  error.status = status;
  return error;
}

export async function apply(ctx, config = {}) {
  const service = new ArchiveCleanupService(ctx, config);
  ctx.effect(() => () => service.dispose(), 'archive-cleanup: lifecycle');
  await service.start();
}

class ArchiveCleanupService {
  constructor(ctx, config) {
    this.ctx = ctx;
    this.config = config ?? {};
    this.dshHome = this.config.dshHome || process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
    this.store = new StateStore(path.join(this.dshHome, 'state', 'archive-cleanup', 'state.json'));
    this.attachments = new AttachmentStore(this.dshHome);
    this.pendingPolicies = new Map();
    this.processing = new Set();
    this.disposed = false;
    this.timer = null;
    this.initialTimer = null;
    this.workspaceChanges = null;
  }

  async start() {
    await this.store.load();
    this.workspaceChanges = this.ctx.get('workspaceChanges') ?? null;
    this.registerRoutes();
    this.ctx.on('session/event', (session, event) => this.onSessionEvent(session, event));
    this.ctx.on('workspace/session-archived', (request) => {
      void this.onArchived(request?.sessionId).catch((error) => this.log('archive policy failed', error));
    });
    this.ctx.on('workspace/session-unarchiving', async (request) => {
      await this.onUnarchiving(request?.sessionId).catch((error) => this.log('unarchive policy failed', error));
    });
    this.ctx.on('workspace/session-deleted', (request) => {
      void this.onDeleted(request?.sessionIds).catch((error) => this.log('delete policy cleanup failed', error));
    });
    const checkIntervalMs = Number.isFinite(this.config.checkIntervalMs) ? this.config.checkIntervalMs : 60_000;
    const initialCheckDelayMs = Number.isFinite(this.config.initialCheckDelayMs) ? this.config.initialCheckDelayMs : 3_000;
    this.timer = setInterval(() => {
      if (!this.disposed) void this.runDue();
    }, checkIntervalMs);
    this.timer.unref?.();
    this.initialTimer = setTimeout(() => {
      if (!this.disposed) void this.runDue();
    }, initialCheckDelayMs);
    this.initialTimer.unref?.();
  }

  dispose() {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    if (this.initialTimer) clearTimeout(this.initialTimer);
    this.timer = null;
    this.initialTimer = null;
  }

  log(message, error) {
    try {
      this.ctx.logger?.warn?.(`archive-cleanup: ${message}`, error);
    } catch {
      // Logging must never turn a contained cleanup failure into a crash.
    }
  }

  registerRoutes() {
    const routes = [
      ['state', () => this.apiState()],
      ['archive', (body) => this.archiveWithPolicy(body)],
      ['policy', (body) => this.updatePolicy(body)],
      ['unarchive', (body) => this.unarchive(body)],
      ['prepare-delete', (body) => this.prepareDelete(body?.sessionId)],
      ['prepare-batch-delete', (body) => this.prepareBatchDelete(body?.sessionIds)],
      ['delete', (body) => this.deleteCleanup(body)],
      ['batch-delete', (body) => this.deleteBatch(body)],
      ['attachments-scan', (body) => this.scanAttachments(body)],
      ['attachments-cleanup', (body) => this.cleanupOrphanAttachments(body)],
      ['workspace-files', (body) => this.listWorkspaceFiles(body?.workspaceId)],
    ];
    for (const [route, handler] of routes) {
      this.ctx.effect(() => this.ctx.connection.fetch.register({
        path: `/api/archive-cleanup/${route}`,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => this.handleRequest(handler, request),
      }), `archive-cleanup: route ${route}`);
    }
  }

  async handleRequest(handler, request) {
    try {
      let body = {};
      const text = await request.text();
      if (text.trim().length > 0) {
        try {
          body = JSON.parse(text);
        } catch {
          throw fail('BAD_REQUEST', '请求内容不是有效的 JSON。', undefined, 400);
        }
      }
      const value = await handler(body ?? {});
      return Response.json({ ok: true, ...value }, {
        headers: { 'cache-control': 'no-store' },
      });
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 400;
      return Response.json({
        ok: false,
        error: {
          code: error?.code || 'ARCHIVE_CLEANUP_FAILED',
          message: error?.message || String(error),
          ...(error?.details === undefined ? {} : { details: error.details }),
        },
      }, {
        status,
        headers: { 'cache-control': 'no-store' },
      });
    }
  }

  async getRunningVersion() {
    try {
      const runtimeVersion = this.ctx.get?.('profileContext')?.runtimeVersion;
      if (typeof runtimeVersion === 'string' && runtimeVersion.length > 0) return runtimeVersion;
    } catch {
      // Earlier DSH releases may not expose the profile context service.
    }
    const dir = process.env.DSH_INSTALL_DIR;
    if (!dir) return '';
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'));
      if (pkg?.name === '@deepseek-ai/dsh' && typeof pkg.version === 'string') return pkg.version;
    } catch {
      // The running version is informational only.
    }
    return '';
  }

  async selfCheck() {
    const wr = this.ctx.workspaceRegistry;
    const sq = this.ctx.sessionQuery;
    const missing = [];
    for (const method of ['list', 'resolveBySession', 'archiveSession', 'unarchiveSession', 'deleteSession']) {
      if (typeof wr?.[method] !== 'function') missing.push(`workspaceRegistry.${method}`);
    }
    for (const method of ['readSession', 'readTitle']) {
      if (typeof sq?.[method] !== 'function') missing.push(`sessionQuery.${method}`);
    }
    if (typeof this.ctx.connection?.fetch?.register !== 'function') missing.push('connection.fetch.register');

    const hasTable = (domainName, tableName) => {
      try {
        const domain = this.ctx.storageDomain.get(domainName);
        const table = domain?.table?.(tableName);
        return Boolean(table && typeof table.delete === 'function');
      } catch {
        return false;
      }
    };
    return {
      core: { ok: missing.length === 0, missing },
      deep: {
        projectionCache: hasTable('session_projcache', 'sessions'),
        autoResume: hasTable('session_auto_resume', 'running'),
        attachments: typeof sq?.listSessions === 'function'
          && typeof sq?.readSession === 'function'
          && await this.attachments.isSupported(),
        worktrees: false,
      },
      fileTrash: { ok: isRecycleBinSupported(), platform: process.platform },
      version: {
        running: await this.getRunningVersion(),
        supported: SUPPORTED_DSH,
      },
    };
  }

  normalizeAttachmentMinAge(body = {}) {
    const raw = Number(body?.minAgeMinutes);
    if (!Number.isFinite(raw)) return DEFAULT_ORPHAN_MIN_AGE_MINUTES;
    return Math.min(10080, Math.max(0, raw));
  }

  async attachmentsAvailable() {
    return typeof this.ctx.sessionQuery?.listSessions === 'function'
      && typeof this.ctx.sessionQuery?.readSession === 'function'
      && await this.attachments.isSupported();
  }

  async collectAttachmentTargets(sessionIds) {
    if (!(await this.attachmentsAvailable())) {
      return { unsupported: true, digests: new Set(), targets: [], failures: [] };
    }
    try {
      return await collectTargetAttachmentRefs(this.ctx.sessionQuery, sessionIds);
    } catch (error) {
      return { digests: new Set(), targets: [], failures: [{ sessionId: '', message: error?.message || String(error) }], scanError: true };
    }
  }

  async scanAttachments(body = {}) {
    const minAgeMinutes = this.normalizeAttachmentMinAge(body);
    if (!(await this.attachmentsAvailable())) {
      return { supported: false, reason: '当前 DSH 没有可识别的附件存储，或会话读取接口不完整；附件已保留。', minAgeMinutes };
    }
    let refs;
    try {
      refs = await collectAllAttachmentRefs(this.ctx.sessionQuery);
    } catch (error) {
      throw fail('ATTACHMENT_SCAN_FAILED', `无法扫描会话来核对附件引用：${error?.message || String(error)}`);
    }
    const scan = await this.attachments.scan(refs.digests, { minAgeMs: minAgeMinutes * 60_000 });
    return {
      supported: true,
      scannedSessions: refs.scanned,
      totalSessions: refs.total,
      failedSessions: refs.failures.length,
      failures: refs.failures.slice(0, 5),
      ...scan,
    };
  }

  async cleanupOrphanAttachments(body = {}) {
    const minAgeMinutes = this.normalizeAttachmentMinAge(body);
    if (!(await this.attachmentsAvailable())) {
      throw fail('ATTACHMENTS_UNAVAILABLE', '当前 DSH 没有可识别的附件存储，或会话读取接口不完整；附件已保留。');
    }
    let refs;
    try {
      refs = await collectAllAttachmentRefs(this.ctx.sessionQuery);
    } catch (error) {
      throw fail('ATTACHMENT_SCAN_FAILED', `无法扫描会话来核对附件引用：${error?.message || String(error)}`);
    }
    if (refs.failures.length > 0) {
      throw fail('ATTACHMENT_SCAN_INCOMPLETE', `有 ${refs.failures.length} 个会话日志无法读取；为避免误删，本次没有清理任何附件。`);
    }
    const scan = await this.attachments.scan(refs.digests, { minAgeMs: minAgeMinutes * 60_000 });
    const result = await this.attachments.deleteOrphans(scan, { clearRequestCache: body?.clearRequestCache !== false });
    return {
      supported: true,
      scannedSessions: refs.scanned,
      minAgeMinutes,
      unreferencedImages: scan.images.unreferencedCount,
      unreferencedImageBytes: scan.images.unreferencedBytes,
      eligibleImages: scan.images.eligibleCount,
      eligibleImageBytes: scan.images.eligibleBytes,
      skippedRecentImages: scan.images.recentCount,
      skippedRecentImageBytes: scan.images.recentBytes,
      eligibleFileObjects: scan.fileObjects.eligibleCount,
      eligibleFileObjectBytes: scan.fileObjects.eligibleBytes,
      requestCacheBefore: scan.requestCache,
      deleted: result,
    };
  }

  async reclaimAttachmentTargets(targetRefs, excludeSessionIds = []) {
    if (targetRefs?.unsupported) {
      return { skipped: true, reason: '当前 DSH 没有可识别的附件存储，或会话读取接口不完整；附件已保留。' };
    }
    if (!(await this.attachmentsAvailable())) {
      return { skipped: true, reason: '当前 DSH 的附件存储或会话读取接口未通过自检，附件已保留。' };
    }
    if (!targetRefs || targetRefs.digests.size === 0) {
      return {
        skipped: false, candidates: 0, objects: 0, bytes: 0, images: 0, files: 0,
        requestCacheFiles: 0, requestCacheBytes: 0, removedDigests: [], failures: [], cacheFailures: [],
      };
    }
    let remaining;
    try {
      remaining = await collectAllAttachmentRefs(this.ctx.sessionQuery, { excludeSessionIds });
    } catch (error) {
      return { skipped: true, reason: `无法核对剩余会话的附件引用：${error?.message || String(error)}`, failures: [] };
    }
    if (remaining.failures.length > 0) {
      return {
        skipped: true,
        reason: `有 ${remaining.failures.length} 个会话日志无法读取，无法确认附件是否仍被引用；附件已保留。`,
        failures: remaining.failures.slice(0, 5),
      };
    }
    const candidates = [...targetRefs.digests].filter((digest) => !remaining.digests.has(digest));
    if (candidates.length === 0) {
      return {
        skipped: false, candidates: 0, objects: 0, bytes: 0, images: 0, files: 0,
        requestCacheFiles: 0, requestCacheBytes: 0, removedDigests: [], failures: [], cacheFailures: [],
        remainingSessions: remaining.scanned, targetLogFailures: targetRefs.failures?.length ?? 0,
      };
    }
    try {
      const result = await this.attachments.deleteDigests(candidates, { clearRequestCache: true });
      return {
        skipped: false,
        remainingSessions: remaining.scanned,
        targetLogFailures: targetRefs.failures?.length ?? 0,
        ...result,
      };
    } catch (error) {
      return { skipped: true, reason: `附件回收失败：${error?.message || String(error)}`, failures: [] };
    }
  }

  async getArchivedIds() {
    try {
      const domain = this.ctx.storageDomain.get('workspace');
      const global = domain?.global?.get?.();
      if (Array.isArray(global?.archivedSessionIds)) return [...global.archivedSessionIds];
    } catch {
      // Fall through to the plugin's own archive policy keys.
    }
    return Object.keys(this.store.state.policies);
  }

  async getSessionDisplay(sessionId, { fallbackToLog = false } = {}) {
    let title = '';
    try {
      const snapshot = await this.ctx.sessionQuery.readTitle(sessionId);
      title = typeof snapshot?.title === 'string' ? snapshot.title : '';
    } catch {
      // Missing titles are expected for legacy or externally removed sessions.
    }
    let workspace = this.ctx.workspaceRegistry.resolveBySession(sessionId);
    let cwd = '';
    if (workspace) {
      try {
        cwd = this.ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId);
      } catch {
        // A workspace can outlive its directory.
      }
    }
    if (!cwd && fallbackToLog) {
      try {
        const snapshot = await this.ctx.sessionQuery.readSession(sessionId);
        cwd = typeof snapshot?.session?.cwd === 'string' ? snapshot.session.cwd : '';
      } catch {
        // The session log may be unavailable; keep whatever display data exists.
      }
    }
    if (!workspace && cwd && typeof this.ctx.workspaceRegistry.resolveByPath === 'function') {
      try {
        workspace = await this.ctx.workspaceRegistry.resolveByPath(cwd);
      } catch {
        // The original directory may have moved or been removed.
      }
    }
    return {
      title,
      workspaceId: workspace?.id ?? '',
      workspaceTitle: workspace?.title ?? '',
      cwd,
    };
  }

  legacyPolicy(sessionId, info) {
    return L.normalizePolicyRecord({
      ...L.DEFAULT_POLICY,
      retentionDays: 30,
      archivedAt: null,
      expiresAt: null,
      legacy: true,
      autoDone: false,
      ...info,
    });
  }

  async apiState() {
    const state = this.store.state;
    const archivedIds = await this.getArchivedIds();
    const sessions = [];
    for (const sessionId of archivedIds) {
      const info = await this.getSessionDisplay(sessionId);
      const stored = state.policies[sessionId];
      const policy = stored ?? this.legacyPolicy(sessionId, info);
      sessions.push({
        sessionId,
        title: info.title || policy.title || '未命名会话',
        workspaceId: info.workspaceId || policy.workspaceId || '',
        workspaceTitle: info.workspaceTitle || policy.workspaceTitle || '未分组',
        cwd: info.cwd || policy.cwd || '',
        policy,
        fileCount: Object.keys(state.ledger[sessionId]?.files ?? {}).length,
      });
    }
    sessions.sort((a, b) => (b.policy.archivedAt ?? 0) - (a.policy.archivedAt ?? 0));

    const workspaces = [];
    for (const workspace of this.ctx.workspaceRegistry.list()) {
      let dir = '';
      try {
        dir = this.ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId);
      } catch {
        // The directory can be missing while the registration survives.
      }
      workspaces.push({
        id: workspace.id,
        title: workspace.title,
        path: dir,
        sessionCount: workspace.sessionIds.length,
      });
    }

    return {
      sessions,
      workspaces,
      notices: state.notices.slice(-10).reverse(),
      compat: await this.selfCheck(),
    };
  }

  async archiveWithPolicy(body) {
    const sessionId = String(body?.sessionId ?? '');
    if (!sessionId) throw fail('SESSION_REQUIRED', '缺少会话 ID。');
    const info = await this.getSessionDisplay(sessionId);
    const policy = L.createPolicyRecord(body?.policy ?? {}, Date.now());
    this.pendingPolicies.set(sessionId, policy);
    try {
      await this.ctx.workspaceRegistry.archiveSession(sessionId);
      await this.store.mutate((state) => {
        state.policies[sessionId] = { ...policy, ...info, legacy: false };
      });
    } finally {
      this.pendingPolicies.delete(sessionId);
    }
    return { policy: this.store.state.policies[sessionId] };
  }

  async updatePolicy(body) {
    const sessionId = String(body?.sessionId ?? '');
    if (!sessionId) throw fail('SESSION_REQUIRED', '缺少会话 ID。');
    const info = await this.getSessionDisplay(sessionId, { fallbackToLog: true });
    const next = L.normalizePolicy(body?.policy ?? {});
    const now = Date.now();
    let saved;
    await this.store.mutate((state) => {
      const existing = state.policies[sessionId];
      if (!existing) throw fail('POLICY_NOT_FOUND', '没有找到这项归档的清理策略，请刷新后重试。');
      const retentionChanged = next.retentionDays !== existing.retentionDays;
      const reset = body?.resetTimer === true || retentionChanged || existing.legacy;
      const archivedAt = reset ? now : existing.archivedAt;
      const cwd = info.cwd || existing.cwd || '';
      const display = {
        title: info.title || existing.title || '',
        workspaceId: info.workspaceId || existing.workspaceId || '',
        workspaceTitle: info.workspaceTitle || existing.workspaceTitle || (cwd ? path.basename(cwd) : ''),
        cwd,
      };
      saved = {
        ...next,
        ...display,
        archivedAt,
        expiresAt: L.computeExpiresAt(archivedAt, next.retentionDays),
        legacy: false,
        autoDone: false,
      };
      state.policies[sessionId] = saved;
    });
    return { policy: saved };
  }

  async unarchive(body) {
    const sessionId = String(body?.sessionId ?? '');
    if (!sessionId) throw fail('SESSION_REQUIRED', '缺少会话 ID。');
    await this.ctx.workspaceRegistry.unarchiveSession(sessionId);
    await this.store.mutate((state) => {
      delete state.policies[sessionId];
    });
    return { sessionId };
  }

  async onArchived(sessionId) {
    if (!sessionId || this.pendingPolicies.has(sessionId)) return;
    const info = await this.getSessionDisplay(sessionId);
    const policy = L.createPolicyRecord({}, Date.now());
    await this.store.mutate((state) => {
      if (!state.policies[sessionId]) {
        state.policies[sessionId] = { ...policy, ...info, legacy: false };
      }
    });
  }

  async onUnarchiving(sessionId) {
    if (!sessionId) return;
    await this.store.mutate((state) => {
      delete state.policies[sessionId];
    });
  }

  async onDeleted(sessionIds) {
    if (!Array.isArray(sessionIds) || sessionIds.length === 0) return;
    await this.store.mutate((state) => {
      for (const sessionId of sessionIds) {
        delete state.policies[sessionId];
        delete state.ledger[sessionId];
      }
    });
  }

  onSessionEvent(session, event) {
    if (this.disposed || !session || !event) return;
    if (event.type === 'workspace/changes') {
      const changes = this.ctx.get('workspaceChanges') ?? this.workspaceChanges;
      if (!changes) return;
      let summary;
      try {
        summary = changes.summary(session.id, event.seq);
      } catch {
        summary = undefined;
      }
      if (summary) void this.captureWorkspaceChanges(session.id, event.seq, summary);
      return;
    }
    if (event.type === 'tool/call') {
      const paths = L.extractPathsFromToolCall(event.data?.name, event.data?.arguments);
      if (paths.length === 0) return;
      const cwd = session.header?.cwd || '';
      const entries = paths.map((item) => ({
        path: cwd && !path.isAbsolute(item.path) ? path.resolve(cwd, item.path) : item.path,
        created: null,
        modified: null,
        deleted: false,
        evidence: 'tool-log',
        updatedAt: Date.now(),
      }));
      void this.store.mutate((state) => {
        const current = state.ledger[session.id]?.files ?? {};
        const merged = [];
        for (const entry of entries) {
          const key = L.normalizePathForCompare(entry.path);
          merged.push({ key, value: L.mergeFileEvidence(current[key], entry) });
        }
        if (!state.ledger[session.id]) state.ledger[session.id] = { files: {} };
        for (const { key, value } of merged) state.ledger[session.id].files[key] = value;
      }).catch((error) => this.log('tool-call ledger write failed', error));
    }
  }

  async captureWorkspaceChanges(sessionId, seq, summary) {
    const changes = this.ctx.get('workspaceChanges') ?? this.workspaceChanges;
    if (!changes) return;
    const files = [];
    for (let index = 0; index < (summary.files ?? []).length; index += 1) {
      const item = summary.files[index];
      const absolute = L.resolveSummaryPath(summary.cwd, item.path);
      if (!absolute) continue;
      let created = null;
      let modified = null;
      let deleted = false;
      try {
        const diff = await changes.diff(sessionId, seq, index, AbortSignal.timeout(1500));
        if (diff?.kind === 'text') {
          if (diff.before === false && diff.after === true) {
            created = true;
            modified = false;
          } else if (diff.before === true && diff.after === false) {
            created = false;
            modified = true;
            deleted = true;
          } else if (diff.before === true) {
            created = false;
            modified = true;
          }
        }
      } catch {
        // A disposed session or a missing snapshot only reduces evidence quality.
      }
      files.push({
        path: absolute,
        created,
        modified,
        deleted,
        evidence: 'workspace-changes',
        updatedAt: Date.now(),
      });
    }
    if (files.length === 0) return;
    await this.store.mutate((state) => {
      if (!state.ledger[sessionId]) state.ledger[sessionId] = { files: {} };
      const current = state.ledger[sessionId].files;
      for (const file of files) {
        const key = L.normalizePathForCompare(file.path);
        current[key] = L.mergeFileEvidence(current[key], file);
      }
    });
  }

  async analyzeSessionFiles(sessionId) {
    const state = this.store.state;
    let snapshot;
    try {
      snapshot = await this.ctx.sessionQuery.readSession(sessionId);
    } catch {
      snapshot = null;
    }
    const info = await this.getSessionDisplay(sessionId);
    const cwd = snapshot?.session?.cwd || info.cwd || '';
    const entries = new Map();
    const initialKeys = new Set(Object.keys(state.ledger[sessionId]?.files ?? {}));
    const additions = [];
    for (const [key, value] of Object.entries(state.ledger[sessionId]?.files ?? {})) {
      entries.set(key, { ...value });
    }
    if (snapshot?.events) {
      for (const item of L.extractToolPathsFromEvents(snapshot.events)) {
        const absolute = cwd && !path.isAbsolute(item.path) ? path.resolve(cwd, item.path) : item.path;
        const key = L.normalizePathForCompare(absolute);
        const incoming = {
          path: absolute,
          created: null,
          modified: null,
          deleted: false,
          evidence: 'tool-log',
          updatedAt: Date.now(),
        };
        entries.set(key, L.mergeFileEvidence(entries.get(key), incoming));
        if (!initialKeys.has(key)) additions.push({ ...entries.get(key), path: absolute });
      }
    }
    if (additions.length > 0) {
      await this.store.mutate((current) => {
        addLedgerFiles(current, sessionId, additions);
      });
    }

    const sharedPaths = new Set();
    for (const [otherId, ledger] of Object.entries(state.ledger)) {
      if (otherId === sessionId) continue;
      for (const key of Object.keys(ledger.files ?? {})) sharedPaths.add(key);
    }

    const files = [];
    for (const entry of entries.values()) {
      const absolute = cwd && !path.isAbsolute(entry.path) ? path.resolve(cwd, entry.path) : entry.path;
      let stat = null;
      try {
        stat = await fs.stat(absolute);
      } catch {
        stat = null;
      }
      const exists = Boolean(stat?.isFile());
      const key = L.normalizePathForCompare(absolute);
      const shared = sharedPaths.has(key);
      const outsideRoot = Boolean(cwd) && !L.isInsideOrEqual(cwd, absolute);
      const safe = exists && Boolean(cwd) && L.isSafeFileCandidate(cwd, absolute) && !shared;
      const file = {
        path: absolute,
        relative: cwd && L.isInsideOrEqual(cwd, absolute) ? path.relative(cwd, absolute) : absolute,
        created: entry.created === true ? true : (entry.created === false ? false : null),
        modified: entry.modified === true ? true : (entry.modified === false ? false : null),
        deleted: entry.deleted === true,
        evidence: entry.evidence,
        exists,
        size: exists ? stat.size : 0,
        mtimeMs: exists ? stat.mtimeMs : 0,
        shared,
        outsideRoot,
        safe,
      };
      file.category = L.categoryOf(file);
      files.push(file);
    }
    files.sort((a, b) => {
      const order = { created: 0, modified: 1, unknown: 2, shared: 3 };
      return (order[a.category] ?? 9) - (order[b.category] ?? 9) || a.relative.localeCompare(b.relative);
    });
    return { files, cwd, snapshot };
  }

  async prepareDelete(sessionId) {
    if (!sessionId) throw fail('SESSION_REQUIRED', '缺少会话 ID。');
    const archivedIds = await this.getArchivedIds();
    if (!archivedIds.includes(sessionId)) throw fail('NOT_ARCHIVED', '这项会话当前不在归档列表中。');
    const state = this.store.state;
    const info = await this.getSessionDisplay(sessionId);
    const policy = state.policies[sessionId] ?? this.legacyPolicy(sessionId, info);
    const analyzed = await this.analyzeSessionFiles(sessionId);
    const defaultSelected = L.defaultSelectedPaths(analyzed.files, policy);
    const warnings = [];
    if (analyzed.files.some((file) => file.exists && file.category === 'unknown')) {
      warnings.push('部分文件来源不确定，默认不会自动清理，需要手动勾选。');
    }
    if (analyzed.files.some((file) => file.shared && file.exists)) {
      warnings.push('有文件被其他会话引用，已标记为共用，不会自动清理。');
    }
    return {
      sessionId,
      title: info.title || policy.title || '未命名会话',
      workspaceTitle: info.workspaceTitle || policy.workspaceTitle || '未分组',
      cwd: analyzed.cwd || policy.cwd || '',
      policy,
      files: analyzed.files,
      defaultSelected,
      warnings,
    };
  }

  collectRequestedFiles(plan, requested) {
    const byKey = new Map(plan.files.map((file) => [L.normalizePathForCompare(file.path), file]));
    const toMove = [];
    for (const item of requested) {
      const key = L.normalizePathForCompare(item?.path);
      const file = byKey.get(key);
      if (!file) throw fail('FILE_NOT_IN_PLAN', '所选文件已不在当前清理清单中，请重新打开删除确认。', { sessionId: plan.sessionId });
      if (file.safe !== true || file.shared === true || file.outsideRoot === true) {
        throw fail('UNSAFE_FILE', `文件不能自动清理：${file.relative || file.path}`, { sessionId: plan.sessionId });
      }
      if (file.exists === false) continue;
      if (Number.isFinite(item?.mtimeMs) && Math.abs(item.mtimeMs - file.mtimeMs) > 1) {
        throw fail('FILE_CHANGED', `文件在确认后发生了变化，请重新确认：${file.relative || file.path}`, { sessionId: plan.sessionId });
      }
      if (Number.isFinite(item?.size) && item.size !== file.size) {
        throw fail('FILE_CHANGED', `文件在确认后发生了变化，请重新确认：${file.relative || file.path}`, { sessionId: plan.sessionId });
      }
      toMove.push(file);
    }
    return toMove;
  }

  normalizeBatchSessionIds(sessionIds) {
    if (!Array.isArray(sessionIds) || sessionIds.length === 0) {
      throw fail('SESSION_REQUIRED', '请选择要删除的归档会话。');
    }
    const ids = [];
    for (const raw of sessionIds) {
      const id = String(raw ?? '').trim();
      if (!id) throw fail('SESSION_REQUIRED', '批量删除列表中有无效的会话。');
      if (ids.includes(id)) throw fail('BAD_REQUEST', '批量删除列表中有重复的会话。');
      ids.push(id);
    }
    return ids;
  }

  async prepareBatchDelete(sessionIds) {
    const ids = this.normalizeBatchSessionIds(sessionIds);
    const sessions = [];
    for (const sessionId of ids) {
      sessions.push(await this.prepareDelete(sessionId));
    }
    return { sessions };
  }

  async deleteBatch(body) {
    const deleteConversation = body?.deleteConversation !== false;
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    if (rawItems.length === 0) throw fail('SESSION_REQUIRED', '请选择要删除的归档会话。');
    const ids = this.normalizeBatchSessionIds(rawItems.map((item) => item?.sessionId));

    // Validate every requested session and file before changing anything.
    const validated = [];
    for (let index = 0; index < rawItems.length; index += 1) {
      const item = rawItems[index];
      const plan = await this.prepareDelete(ids[index]);
      const requested = Array.isArray(item?.files) ? item.files : [];
      const files = this.collectRequestedFiles(plan, requested);
      if (!deleteConversation && files.length === 0) {
        throw fail('NOTHING_SELECTED', `会话「${plan.title}」没有勾选任何要清理的内容。`, { sessionId: plan.sessionId });
      }
      validated.push({ sessionId: plan.sessionId, plan, files });
    }

    let attachmentTargets = null;
    if (deleteConversation) {
      attachmentTargets = await this.collectAttachmentTargets(validated.map((entry) => entry.sessionId));
    }

    const deleted = [];
    const failed = [];
    const deletedSessionIds = [];
    for (const entry of validated) {
      try {
        const result = await this.deleteCleanup({
          sessionId: entry.sessionId,
          deleteConversation,
          files: entry.files.map((file) => ({ path: file.path, mtimeMs: file.mtimeMs, size: file.size })),
        }, { manageAttachments: false });
        deletedSessionIds.push(...(result.deletedSessionIds ?? []));
        deleted.push({
          sessionId: entry.sessionId,
          title: entry.plan.title,
          filesMoved: result.filesMoved,
          deletedSessionIds: result.deletedSessionIds,
        });
      } catch (error) {
        failed.push({
          sessionId: entry.sessionId,
          title: entry.plan.title,
          code: error?.code || 'BATCH_DELETE_FAILED',
          message: error?.message || String(error),
        });
      }
    }

    let attachments = null;
    if (deleteConversation && attachmentTargets) {
      try {
        attachments = await this.reclaimAttachmentTargets(attachmentTargets, deletedSessionIds);
      } catch (error) {
        attachments = { skipped: true, reason: `附件回收失败：${error?.message || String(error)}` };
        this.log('batch attachment cleanup failed', error);
      }
    }

    await this.store.mutate((state) => {
      const attachmentNote = attachments && !attachments.skipped && (attachments.objects ?? 0) > 0
        ? ` 附件回收 ${attachments.objects} 个。`
        : '';
      addNotice(state, `批量删除完成：成功 ${deleted.length} 个，失败 ${failed.length} 个。${attachmentNote}`);
    });

    return {
      deleteConversation,
      deleted,
      failed,
      deletedCount: deleted.length,
      failedCount: failed.length,
      attachments,
    };
  }

  async deleteCleanup(body, options = {}) {
    const sessionId = String(body?.sessionId ?? '');
    if (!sessionId) throw fail('SESSION_REQUIRED', '缺少会话 ID。');
    const deleteConversation = body?.deleteConversation !== false;
    const manageAttachments = options.manageAttachments !== false;
    const requested = Array.isArray(body?.files) ? body.files : [];
    const plan = await this.prepareDelete(sessionId);
    const toMove = this.collectRequestedFiles(plan, requested);
    if (!deleteConversation && toMove.length === 0) {
      throw fail('NOTHING_SELECTED', '没有勾选任何要清理的内容。');
    }
    let attachmentTargets = null;
    if (deleteConversation && manageAttachments) {
      attachmentTargets = await this.collectAttachmentTargets([sessionId]);
    }

    let moved = [];
    if (toMove.length > 0) {
      const trash = await moveFilesToRecycleBin(toMove.map((file) => file.path), { dshHome: this.dshHome });
      if (!trash.ok) {
        throw fail(trash.error?.code || 'TRASH_FAILED', trash.error?.message || '移到回收站失败。', { results: trash.results });
      }
      moved = toMove.map((file) => file.path);
    }

    let deletedIds = [];
    let residue = null;
    try {
      if (deleteConversation) {
        deletedIds = await this.ctx.workspaceRegistry.deleteSession(sessionId);
        residue = await this.cleanResidue(deletedIds);
        if (manageAttachments && attachmentTargets) {
          try {
            residue.attachments = await this.reclaimAttachmentTargets(attachmentTargets, deletedIds);
          } catch (error) {
            residue.attachments = { skipped: true, reason: `附件回收失败：${error?.message || String(error)}` };
            this.log('attachment cleanup failed', error);
          }
        }
      }
    } catch (error) {
      await this.store.mutate((state) => {
        addNotice(state, moved.length > 0
          ? `工作文件已移到回收站，但会话记录未删除：${error?.message || String(error)}`
          : `删除会话记录失败：${error?.message || String(error)}`);
      });
      throw fail('SESSION_DELETE_FAILED', moved.length > 0
        ? `工作文件已移到回收站，但会话记录未删除：${error?.message || String(error)}`
        : `删除会话记录失败：${error?.message || String(error)}`, { filesMoved: moved });
    }

    await this.store.mutate((state) => {
      if (deleteConversation) {
        for (const id of deletedIds) {
          delete state.policies[id];
          delete state.ledger[id];
        }
        const suffix = moved.length > 0 ? `，${moved.length} 个工作文件已移到回收站` : '，工作文件已保留';
        addNotice(state, `已删除会话「${plan.title}」${suffix}。`);
      } else {
        removeLedgerFiles(state, sessionId, moved);
        addNotice(state, `已清理 ${moved.length} 个工作文件；会话记录保留。`);
      }
    });

    return {
      sessionId,
      deleteConversation,
      deletedSessionIds: deletedIds,
      filesMoved: moved,
      residue,
    };
  }

  async cleanResidue(sessionIds) {
    const result = {
      projectionCache: { deleted: 0, skipped: false },
      autoResume: { deleted: 0, skipped: false },
      attachments: { skipped: true, reason: '附件回收由外层调用统一处理。' },
      worktrees: { skipped: true, reason: '工作树由 DSH 归档流程处理，分支和脏文件保留。' },
    };
    try {
      const domain = this.ctx.storageDomain.get('session_projcache');
      const table = domain?.table?.('sessions');
      if (!table) {
        result.projectionCache.skipped = true;
      } else {
        for (const id of sessionIds) {
          await table.delete(id);
          result.projectionCache.deleted += 1;
        }
      }
    } catch (error) {
      result.projectionCache.skipped = true;
      result.projectionCache.error = String(error?.message || error);
    }
    try {
      const domain = this.ctx.storageDomain.get('session_auto_resume');
      const table = domain?.table?.('running');
      if (!table) {
        result.autoResume.skipped = true;
      } else {
        for (const id of sessionIds) {
          await table.delete(id);
          result.autoResume.deleted += 1;
        }
      }
    } catch (error) {
      result.autoResume.skipped = true;
      result.autoResume.error = String(error?.message || error);
    }
    return result;
  }

  async listWorkspaceFiles(workspaceId) {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId);
    if (!workspace) throw fail('WORKSPACE_NOT_FOUND', '没有找到这个工作区。');
    const root = this.ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId);
    const refs = new Map();
    for (const [sessionId, ledger] of Object.entries(this.store.state.ledger)) {
      for (const key of Object.keys(ledger.files ?? {})) {
        if (!refs.has(key)) refs.set(key, []);
        refs.get(key).push(sessionId);
      }
    }
    const files = [];
    let truncated = false;
    const walk = async (dir, relative = '', depth = 0) => {
      if (files.length >= MAX_WORKSPACE_FILES || depth > 5) {
        truncated = true;
        return;
      }
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (files.length >= MAX_WORKSPACE_FILES) {
          truncated = true;
          return;
        }
        const full = path.join(dir, entry.name);
        const rel = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) await walk(full, rel, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        let stat;
        try {
          stat = await fs.stat(full);
        } catch {
          continue;
        }
        const key = L.normalizePathForCompare(full);
        files.push({
          path: full,
          relative: rel,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          sessionRefs: refs.get(key) ?? [],
          likelyTemp: L.isLikelyTempFile(full),
        });
      }
    };
    await walk(root);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return {
      workspace: { id: workspace.id, title: workspace.title, path: root },
      files,
      truncated,
    };
  }

  async runDue() {
    if (this.disposed) return;
    const now = Date.now();
    const due = Object.entries(this.store.state.policies)
      .filter(([, policy]) => L.isDue(policy, now))
      .map(([sessionId]) => sessionId);
    for (const sessionId of due) {
      if (this.processing.has(sessionId)) continue;
      this.processing.add(sessionId);
      try {
        const policy = this.store.state.policies[sessionId];
        if (!policy) continue;
        const plan = await this.prepareDelete(sessionId);
        const selected = plan.files
          .filter((file) => plan.defaultSelected.includes(file.path))
          .map((file) => ({ path: file.path, mtimeMs: file.mtimeMs, size: file.size }));
        const changedAfterArchive = plan.files
          .filter((file) => plan.defaultSelected.includes(file.path))
          .filter((file) => file.exists && file.mtimeMs > (policy.archivedAt ?? 0) + 2_000);
        if (changedAfterArchive.length > 0) {
          await this.store.mutate((state) => {
            addNotice(state, `到期清理未完成：${changedAfterArchive.length} 个工作文件在归档后被修改，已保留会话和文件。`);
          });
          continue;
        }
        if (!policy.conversation && selected.length === 0) {
          await this.store.mutate((state) => {
            if (state.policies[sessionId]) state.policies[sessionId].autoDone = true;
            addNotice(state, '到期时没有可自动清理的工作文件，会话记录保留。');
          });
          continue;
        }
        const result = await this.deleteCleanup({
          sessionId,
          deleteConversation: policy.conversation,
          files: selected,
        });
        if (!policy.conversation) {
          await this.store.mutate((state) => {
            if (state.policies[sessionId]) state.policies[sessionId].autoDone = true;
          });
        }
        if (result.filesMoved.length > 0 || result.deletedSessionIds.length > 0) {
          this.log(`due cleanup completed for ${sessionId}`);
        }
      } catch (error) {
        await this.store.mutate((state) => {
          addNotice(state, `到期清理未完成：${error?.message || String(error)}`);
        }).catch(() => {});
        this.log(`due cleanup failed for ${sessionId}`, error);
      } finally {
        this.processing.delete(sessionId);
      }
    }
  }
}
