import fs from 'node:fs/promises';
import path from 'node:path';

export const ATTACHMENT_DIGEST_RE = /^[0-9a-f]{64}$/;
export const DEFAULT_ORPHAN_MIN_AGE_MINUTES = 10;

/**
 * DSH attachment references carry `attachmentId: "sha256:<hex>"`.
 * Only plain 64-char lower-case sha256 digests are accepted for file operations.
 */
export function digestFromAttachmentId(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (/^sha256:[0-9a-f]{64}$/i.test(text)) return text.slice(7).toLowerCase();
  return ATTACHMENT_DIGEST_RE.test(text) ? text : '';
}

export function collectAttachmentDigests(value, into = new Set()) {
  if (value === null || typeof value !== 'object') return into;
  if (Array.isArray(value)) {
    for (const item of value) collectAttachmentDigests(item, into);
    return into;
  }
  for (const [key, item] of Object.entries(value)) {
    if (key === 'attachmentId') {
      const digest = digestFromAttachmentId(item);
      if (digest) into.add(digest);
    } else if (item !== null && typeof item === 'object') {
      collectAttachmentDigests(item, into);
    }
  }
  return into;
}

export function collectDigestsFromEvents(events, into = new Set()) {
  for (const event of events ?? []) {
    collectAttachmentDigests(event?.data ?? event, into);
  }
  return into;
}

function childIndex(records) {
  const children = new Map();
  for (const record of records ?? []) {
    const id = record?.header?.id;
    const parent = record?.header?.parentSession;
    if (!id || !parent) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(id);
  }
  return children;
}

/**
 * Collect attachment digests referenced by the sessions about to be deleted,
 * including their subagent/side descendants. Forked children may also be
 * included here; that only adds harmless extra candidates because surviving
 * forks are counted again in the remaining-reference scan.
 */
export async function collectTargetAttachmentRefs(sessionQuery, rootSessionIds) {
  const roots = [...new Set((rootSessionIds ?? []).filter(Boolean))];
  if (roots.length === 0) return { digests: new Set(), targets: [], failures: [] };
  if (typeof sessionQuery?.listSessions !== 'function' || typeof sessionQuery?.readSession !== 'function') {
    throw new Error('当前 DSH 不提供会话列表读取接口。');
  }
  const records = await sessionQuery.listSessions();
  const children = childIndex(records);
  const targets = new Set(roots);
  const queue = [...roots];
  for (let index = 0; index < queue.length; index += 1) {
    for (const child of children.get(queue[index]) ?? []) {
      if (targets.has(child)) continue;
      targets.add(child);
      queue.push(child);
    }
  }
  const digests = new Set();
  const failures = [];
  for (const sessionId of targets) {
    try {
      const snapshot = await sessionQuery.readSession(sessionId);
      collectDigestsFromEvents(snapshot?.events, digests);
    } catch (error) {
      failures.push({ sessionId, message: error?.message || String(error) });
    }
  }
  return { digests, targets: [...targets], failures };
}

/**
 * Collect attachment digests referenced by every remaining session. Any read
 * failure is reported so callers can refuse to delete attachments.
 */
export async function collectAllAttachmentRefs(sessionQuery, { excludeSessionIds = [] } = {}) {
  if (typeof sessionQuery?.listSessions !== 'function' || typeof sessionQuery?.readSession !== 'function') {
    throw new Error('当前 DSH 不提供会话列表读取接口。');
  }
  const records = await sessionQuery.listSessions();
  const excluded = new Set(excludeSessionIds);
  const ids = [...new Set((records ?? []).map((record) => record?.header?.id).filter((id) => id && !excluded.has(id)))];
  const digests = new Set();
  const failures = [];
  let scanned = 0;
  for (const sessionId of ids) {
    try {
      const snapshot = await sessionQuery.readSession(sessionId);
      collectDigestsFromEvents(snapshot?.events, digests);
      scanned += 1;
    } catch (error) {
      failures.push({ sessionId, message: error?.message || String(error) });
    }
  }
  return { digests, scanned, total: ids.length, failures };
}

async function listContentAddressedFiles(root) {
  let prefixes;
  try {
    prefixes = await fs.readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const out = [];
  for (const prefix of prefixes) {
    if (!prefix.isDirectory()) continue;
    const dir = path.join(root, prefix.name);
    let files;
    try {
      files = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
    for (const file of files) {
      if (!file.isFile()) continue;
      const digest = file.name.toLowerCase();
      if (!ATTACHMENT_DIGEST_RE.test(digest)) continue;
      const full = path.join(dir, file.name);
      const stat = await fs.stat(full);
      out.push({ digest, path: full, size: stat.size, mtimeMs: stat.mtimeMs });
    }
  }
  return out;
}

async function walkFiles(root) {
  const out = [];
  const visit = async (dir) => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(full);
      } else if (entry.isFile()) {
        const stat = await fs.stat(full);
        out.push({ path: full, size: stat.size });
      }
    }
  };
  await visit(root);
  return out;
}

function summarizeOrphans(items, referenced, cutoff) {
  const unreferenced = items.filter((item) => !referenced.has(item.digest));
  const eligible = unreferenced.filter((item) => item.mtimeMs <= cutoff);
  const recent = unreferenced.filter((item) => item.mtimeMs > cutoff);
  const bytes = (list) => list.reduce((total, item) => total + item.size, 0);
  return {
    totalCount: items.length,
    totalBytes: bytes(items),
    unreferencedCount: unreferenced.length,
    unreferencedBytes: bytes(unreferenced),
    eligibleCount: eligible.length,
    eligibleBytes: bytes(eligible),
    recentCount: recent.length,
    recentBytes: bytes(recent),
    eligibleDigests: eligible.map((item) => item.digest),
  };
}

export class AttachmentStore {
  constructor(dshHome) {
    this.dshHome = dshHome;
    this.v1 = path.join(dshHome, 'attachments', 'v1');
    this.objectsDir = path.join(this.v1, 'objects');
    this.fileObjectsDir = path.join(this.v1, 'file-objects');
    this.filesDir = path.join(this.v1, 'files');
    this.requestCacheDir = path.join(dshHome, 'cache', 'attachments', 'request-images');
  }

  async isSupported() {
    try {
      const stat = await fs.stat(this.v1);
      return stat.isDirectory();
    } catch {
      return false;
    }
  }

  async listRequestCacheFiles() {
    return walkFiles(this.requestCacheDir);
  }

  async requestCacheStats() {
    const files = await this.listRequestCacheFiles();
    return { files: files.length, bytes: files.reduce((total, file) => total + file.size, 0) };
  }

  async scan(referencedDigests, { minAgeMs = DEFAULT_ORPHAN_MIN_AGE_MINUTES * 60_000, now = Date.now() } = {}) {
    const referenced = new Set(referencedDigests ?? []);
    const cutoff = now - Math.max(0, Number.isFinite(minAgeMs) ? minAgeMs : DEFAULT_ORPHAN_MIN_AGE_MINUTES * 60_000);
    const images = summarizeOrphans(await listContentAddressedFiles(this.objectsDir), referenced, cutoff);
    const fileObjects = summarizeOrphans(await listContentAddressedFiles(this.fileObjectsDir), referenced, cutoff);
    return {
      images,
      fileObjects,
      requestCache: await this.requestCacheStats(),
      minAgeMinutes: Math.round((Math.max(0, Number.isFinite(minAgeMs) ? minAgeMs : DEFAULT_ORPHAN_MIN_AGE_MINUTES * 60_000) / 60_000) * 100) / 100,
      scannedAt: now,
    };
  }

  async deleteImageObjects(digests) {
    const removed = [];
    const failures = [];
    for (const raw of digests ?? []) {
      const digest = String(raw ?? '').toLowerCase();
      if (!ATTACHMENT_DIGEST_RE.test(digest)) continue;
      const target = path.join(this.objectsDir, digest.slice(0, 2), digest);
      try {
        const stat = await fs.stat(target);
        if (!stat.isFile()) continue;
        await fs.unlink(target);
        removed.push({ kind: 'image', digest, bytes: stat.size });
      } catch (error) {
        if (error?.code === 'ENOENT') continue;
        failures.push({ kind: 'image', digest, message: error?.message || String(error) });
      }
    }
    return { removed, failures };
  }

  async deleteFileObjects(digests) {
    const removed = [];
    const failures = [];
    for (const raw of digests ?? []) {
      const digest = String(raw ?? '').toLowerCase();
      if (!ATTACHMENT_DIGEST_RE.test(digest)) continue;
      const target = path.join(this.fileObjectsDir, digest.slice(0, 2), digest);
      const refDir = path.join(this.filesDir, digest.slice(0, 2), digest);
      let bytes = 0;
      let existed = false;
      try {
        const stat = await fs.stat(target);
        if (stat.isFile()) {
          existed = true;
          bytes = stat.size;
        }
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          failures.push({ kind: 'file-object', digest, message: error?.message || String(error) });
          continue;
        }
      }
      try {
        const refs = await walkFiles(refDir);
        if (refs.length > 0) existed = true;
        await fs.rm(refDir, { recursive: true, force: true });
      } catch (error) {
        failures.push({ kind: 'file-ref', digest, message: error?.message || String(error) });
        continue;
      }
      if (!existed) continue;
      if (bytes > 0) {
        try {
          await fs.unlink(target);
        } catch (error) {
          if (error?.code !== 'ENOENT') {
            failures.push({ kind: 'file-object', digest, message: error?.message || String(error) });
            continue;
          }
        }
      }
      removed.push({ kind: 'file', digest, bytes });
    }
    return { removed, failures };
  }

  async clearRequestCache() {
    const files = await this.listRequestCacheFiles();
    let deleted = 0;
    let bytes = 0;
    const failures = [];
    for (const file of files) {
      try {
        await fs.unlink(file.path);
        deleted += 1;
        bytes += file.size;
      } catch (error) {
        if (error?.code === 'ENOENT') continue;
        failures.push({ path: file.path, message: error?.message || String(error) });
      }
    }
    return { files: deleted, bytes, failed: failures.length, failures };
  }

  async deleteOrphans(plan, { clearRequestCache = true } = {}) {
    const images = await this.deleteImageObjects(plan?.images?.eligibleDigests);
    const files = await this.deleteFileObjects(plan?.fileObjects?.eligibleDigests);
    const cache = clearRequestCache ? await this.clearRequestCache() : { files: 0, bytes: 0, failed: 0, failures: [] };
    const removed = [...images.removed, ...files.removed];
    return {
      objects: removed.length,
      bytes: removed.reduce((total, item) => total + item.bytes, 0),
      images: images.removed.length,
      files: files.removed.length,
      requestCacheFiles: cache.files,
      requestCacheBytes: cache.bytes,
      removedDigests: removed.map((item) => item.digest),
      failures: [...images.failures, ...files.failures],
      cacheFailures: cache.failures,
    };
  }

  async deleteDigests(digests, { clearRequestCache = true } = {}) {
    const list = [...new Set((digests ?? []).map((item) => String(item ?? '').toLowerCase()).filter((item) => ATTACHMENT_DIGEST_RE.test(item)))];
    const images = await this.deleteImageObjects(list);
    const files = await this.deleteFileObjects(list);
    const removedAny = images.removed.length > 0 || files.removed.length > 0;
    const cache = clearRequestCache && removedAny
      ? await this.clearRequestCache()
      : { files: 0, bytes: 0, failed: 0, failures: [] };
    const removed = [...images.removed, ...files.removed];
    return {
      candidateCount: list.length,
      objects: removed.length,
      bytes: removed.reduce((total, item) => total + item.bytes, 0),
      images: images.removed.length,
      files: files.removed.length,
      requestCacheFiles: cache.files,
      requestCacheBytes: cache.bytes,
      removedDigests: removed.map((item) => item.digest),
      failures: [...images.failures, ...files.failures],
      cacheFailures: cache.failures,
    };
  }
}
