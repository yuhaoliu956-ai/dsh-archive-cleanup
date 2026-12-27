import path from 'node:path';

export const RETENTION_OPTIONS = [7, 30];
export const DEFAULT_RETENTION_DAYS = 30;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_POLICY = Object.freeze({
  conversation: true,
  filesCreated: true,
  filesModified: false,
  filesUnknown: false,
  forks: false,
});

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeRetentionDays(value) {
  const n = Number(value);
  return RETENTION_OPTIONS.includes(n) ? n : DEFAULT_RETENTION_DAYS;
}

export function normalizePolicy(input = {}) {
  const value = isRecord(input) ? input : {};
  return {
    retentionDays: normalizeRetentionDays(value.retentionDays),
    conversation: value.conversation !== false,
    filesCreated: value.filesCreated !== false,
    filesModified: value.filesModified === true,
    filesUnknown: value.filesUnknown === true,
    forks: value.forks === true,
  };
}

export function computeExpiresAt(archivedAt, retentionDays) {
  return archivedAt + normalizeRetentionDays(retentionDays) * DAY_MS;
}

export function createPolicyRecord(input = {}, now = Date.now()) {
  const policy = normalizePolicy(input);
  return {
    ...policy,
    archivedAt: now,
    expiresAt: computeExpiresAt(now, policy.retentionDays),
    legacy: false,
    autoDone: false,
  };
}

export function normalizePolicyRecord(record) {
  if (!isRecord(record)) return null;
  const policy = normalizePolicy(record);
  const archivedAt = Number.isFinite(record.archivedAt) ? record.archivedAt : null;
  const expiresAt = Number.isFinite(record.expiresAt) ? record.expiresAt : null;
  return {
    ...policy,
    archivedAt,
    expiresAt,
    legacy: record.legacy === true || archivedAt === null,
    autoDone: record.autoDone === true,
    title: typeof record.title === 'string' ? record.title : '',
    workspaceId: typeof record.workspaceId === 'string' ? record.workspaceId : '',
    workspaceTitle: typeof record.workspaceTitle === 'string' ? record.workspaceTitle : '',
    cwd: typeof record.cwd === 'string' ? record.cwd : '',
  };
}

export function isDue(record, now = Date.now()) {
  return Boolean(
    record &&
    !record.legacy &&
    !record.autoDone &&
    Number.isFinite(record.expiresAt) &&
    record.expiresAt <= now,
  );
}

export function policySummary(policy) {
  if (!policy) return '未设置';
  const parts = [];
  if (policy.conversation) parts.push('对话');
  if (policy.filesCreated) parts.push('新建文件');
  if (policy.filesModified) parts.push('改动文件');
  if (policy.filesUnknown) parts.push('不确定文件');
  if (parts.length === 0) return '不自动清理';
  return parts.join(' + ');
}

export function normalizePathForCompare(value) {
  const normalized = path.normalize(String(value ?? ''));
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function isInsideOrEqual(root, candidate) {
  if (!root || !candidate) return false;
  const rel = path.relative(path.resolve(root), path.resolve(candidate));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function isSubPath(root, candidate) {
  if (!root || !candidate) return false;
  const rel = path.relative(path.resolve(root), path.resolve(candidate));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function isSafeFileCandidate(root, candidate) {
  return isSubPath(root, candidate);
}

export function categoryOf(file) {
  if (file.shared === true) return 'shared';
  if (file.created === true) return 'created';
  if (file.modified === true || file.created === false) return 'modified';
  return 'unknown';
}

export function defaultSelectedPaths(files, policy) {
  const p = normalizePolicy(policy);
  return (files ?? [])
    .filter((file) => file && file.exists !== false && file.deleted !== true && file.safe !== false && file.outsideRoot !== true && file.shared !== true)
    .filter((file) => {
      if (file.created === true) return p.filesCreated;
      if (file.created !== true && file.modified === true) return p.filesModified;
      return p.filesUnknown;
    })
    .map((file) => file.path);
}

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function safeJsonParse(text) {
  if (typeof text !== 'string') return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const PATCH_LINE = /^\*\*\* (?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/gm;
const FILE_TOOL_NAME = /(?:write|edit|patch|replace|delete|move|rename)/i;
const PATH_KEYS = ['path', 'file_path', 'filePath', 'target_file', 'filename', 'file'];

export function pathsFromPatch(text) {
  if (typeof text !== 'string' || !text.includes('*** ')) return [];
  const out = [];
  for (const match of text.matchAll(PATCH_LINE)) {
    const value = String(match[1] ?? '').trim();
    if (value) out.push(value);
  }
  return out;
}

function addUniquePath(out, seen, value, tool) {
  if (typeof value !== 'string') return;
  const candidate = value.trim();
  if (!candidate) return;
  const key = normalizePathForCompare(candidate);
  if (seen.has(key)) return;
  seen.add(key);
  out.push({ path: candidate, tool });
}

export function extractPathsFromToolCall(name, args) {
  const out = [];
  const seen = new Set();
  const tool = typeof name === 'string' ? name.toLowerCase() : '';
  if (!tool || (!FILE_TOOL_NAME.test(tool) && !/^(write|edit|apply_patch|str_replace_editor)$/.test(tool))) return out;
  let value = safeJsonParse(args);
  if (typeof value === 'string') {
    for (const item of pathsFromPatch(value)) addUniquePath(out, seen, item, tool);
    return out;
  }
  if (!isRecord(value)) return out;
  for (const key of PATH_KEYS) addUniquePath(out, seen, value[key], tool);
  for (const key of ['patch', 'input', 'diff']) {
    if (typeof value[key] === 'string') {
      for (const item of pathsFromPatch(value[key])) addUniquePath(out, seen, item, tool);
    }
  }
  if (isRecord(value.args)) {
    for (const item of extractPathsFromToolCall(name, value.args)) addUniquePath(out, seen, item.path, tool);
  }
  return out;
}

export function extractToolPathsFromEvents(events) {
  const out = [];
  const seen = new Set();
  for (const event of events ?? []) {
    if (!event || event.type !== 'tool/call') continue;
    const data = event.data ?? {};
    for (const item of extractPathsFromToolCall(data.name, data.arguments)) {
      const key = normalizePathForCompare(item.path);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export function resolveSummaryPath(cwd, filePath) {
  if (typeof filePath !== 'string' || filePath.length === 0) return '';
  if (path.isAbsolute(filePath)) return path.normalize(filePath);
  return path.resolve(cwd || '.', filePath);
}

export function mergeFileEvidence(existing, incoming) {
  const base = isRecord(existing) ? existing : {};
  const next = isRecord(incoming) ? incoming : {};
  const out = { ...base, ...next };
  const created = base.created === true || next.created === true
    ? true
    : (base.created === false || next.created === false ? false : null);
  const modified = base.modified === true || next.modified === true
    ? true
    : (base.modified === false || next.modified === false ? false : null);
  out.created = created;
  out.modified = modified;
  out.deleted = base.deleted === true || next.deleted === true;
  out.evidence = base.evidence === 'workspace-changes' || next.evidence === 'workspace-changes'
    ? 'workspace-changes'
    : (next.evidence || base.evidence || 'session-log');
  out.updatedAt = Number.isFinite(next.updatedAt) ? next.updatedAt : Date.now();
  return out;
}

export function fileNameFromPath(value) {
  return path.basename(String(value ?? ''));
}

export function isLikelyTempFile(filePath) {
  const name = fileNameFromPath(filePath);
  return /^(~\$|\.~|~)/.test(name)
    || /\.(tmp|temp|bak|orig|old|log|swp|swo)$/i.test(name)
    || /\.bak[-_.]/i.test(name)
    || /^(tmp|temp)[-_.]/i.test(name);
}
