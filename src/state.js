import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  isRecord,
  normalizePathForCompare,
  normalizePolicyRecord,
} from './lib.js';

export const STATE_VERSION = 1;

export function emptyState() {
  return {
    version: STATE_VERSION,
    policies: {},
    ledger: {},
    notices: [],
  };
}

function normalizeLedgerEntry(entry) {
  if (!isRecord(entry) || !isRecord(entry.files)) return { files: {} };
  const files = {};
  for (const [key, value] of Object.entries(entry.files)) {
    if (!isRecord(value) || typeof value.path !== 'string' || value.path.length === 0) continue;
    files[key] = {
      path: value.path,
      created: value.created === true ? true : (value.created === false ? false : null),
      modified: value.modified === true ? true : (value.modified === false ? false : null),
      deleted: value.deleted === true,
      evidence: typeof value.evidence === 'string' ? value.evidence : 'session-log',
      updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : 0,
    };
  }
  return { files };
}

export function normalizeState(raw) {
  if (!isRecord(raw) || raw.version !== STATE_VERSION) return null;
  const state = emptyState();
  if (isRecord(raw.policies)) {
    for (const [sessionId, record] of Object.entries(raw.policies)) {
      const normalized = normalizePolicyRecord(record);
      if (sessionId && normalized) state.policies[sessionId] = normalized;
    }
  }
  if (isRecord(raw.ledger)) {
    for (const [sessionId, entry] of Object.entries(raw.ledger)) {
      if (!sessionId) continue;
      state.ledger[sessionId] = normalizeLedgerEntry(entry);
    }
  }
  if (Array.isArray(raw.notices)) {
    state.notices = raw.notices.filter((item) => typeof item === 'string').slice(-30);
  }
  return state;
}

export class StateStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = null;
    this.queue = Promise.resolve();
  }

  async load() {
    if (this.state !== null) return this.state;
    let text;
    try {
      text = await fs.readFile(this.filePath, 'utf8');
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        this.state = emptyState();
        return this.state;
      }
      throw error;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    const normalized = normalizeState(parsed);
    if (normalized) {
      this.state = normalized;
      return this.state;
    }
    await this.backupCorrupt();
    this.state = emptyState();
    return this.state;
  }

  async backupCorrupt() {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      await fs.copyFile(this.filePath, `${this.filePath}.corrupt.${stamp}`);
    } catch {
      // A corrupt state file must never block the plugin from starting.
    }
  }

  async save() {
    const state = this.state ?? emptyState();
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8');
    try {
      await fs.rename(tmp, this.filePath);
    } catch (error) {
      await fs.unlink(tmp).catch(() => {});
      throw error;
    }
  }

  async mutate(mutator) {
    const run = this.queue.then(async () => {
      const state = await this.load();
      const result = await mutator(state);
      await this.save();
      return result;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

export function addLedgerFiles(state, sessionId, files) {
  if (!state.ledger[sessionId]) state.ledger[sessionId] = { files: {} };
  const ledger = state.ledger[sessionId].files;
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || file.path.length === 0) continue;
    const key = normalizePathForCompare(file.path);
    ledger[key] = file;
  }
}

export function removeLedgerFiles(state, sessionId, pathsToRemove) {
  const entry = state.ledger[sessionId];
  if (!entry) return 0;
  let removed = 0;
  for (const filePath of pathsToRemove ?? []) {
    const key = normalizePathForCompare(filePath);
    if (entry.files[key]) {
      delete entry.files[key];
      removed += 1;
    }
  }
  if (Object.keys(entry.files).length === 0) delete state.ledger[sessionId];
  return removed;
}

export function addNotice(state, text) {
  if (!text) return;
  state.notices.push(String(text));
  if (state.notices.length > 30) state.notices = state.notices.slice(-30);
}
