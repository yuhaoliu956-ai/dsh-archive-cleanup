import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export function isRecycleBinSupported() {
  return process.platform === 'win32';
}

function escapePowerShellSingleQuoted(value) {
  return String(value).replaceAll("'", "''");
}

function buildPowerShell(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function parseResult(stdout) {
  const text = String(stdout ?? '').trim();
  if (!text) return [];
  const arrayStart = text.indexOf('[');
  const arrayEnd = text.lastIndexOf(']');
  if (arrayStart >= 0 && arrayEnd > arrayStart) {
    return JSON.parse(text.slice(arrayStart, arrayEnd + 1));
  }
  const objectStart = text.indexOf('{');
  const objectEnd = text.lastIndexOf('}');
  if (objectStart >= 0 && objectEnd > objectStart) {
    return [JSON.parse(text.slice(objectStart, objectEnd + 1))];
  }
  throw new Error('Recycle-bin helper returned no JSON');
}

/**
 * Move files to the Windows Recycle Bin. Never falls back to permanent unlink.
 * The helper receives the paths through a plugin-owned JSON file so spaces and
 * non-ASCII characters are not embedded in a command line.
 */
export async function moveFilesToRecycleBin(filePaths, options = {}) {
  const paths = [...new Set((filePaths ?? []).filter((item) => typeof item === 'string' && item.length > 0))];
  if (paths.length === 0) return { ok: true, results: [] };
  if (!isRecycleBinSupported()) {
    return {
      ok: false,
      error: { code: 'UNSUPPORTED_PLATFORM', message: '当前系统暂不支持自动移到回收站。' },
      results: [],
    };
  }
  const dshHome = options.dshHome;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 30_000;
  if (!dshHome) throw new Error('dshHome is required');
  const tmpDir = path.join(dshHome, 'state', 'archive-cleanup', 'tmp');
  await fs.mkdir(tmpDir, { recursive: true });
  const inputFile = path.join(tmpDir, `trash-${process.pid}-${randomUUID()}.json`);
  await fs.writeFile(inputFile, JSON.stringify(paths), 'utf8');

  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName Microsoft.VisualBasic',
    `$paths = @(Get-Content -LiteralPath '${escapePowerShellSingleQuoted(inputFile)}' -Raw -Encoding UTF8 | ConvertFrom-Json)`,
    '$results = @()',
    'foreach ($p in $paths) {',
    '  try {',
    "    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile([string]$p, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)",
    "    $results += [pscustomobject]@{ path = [string]$p; ok = $true }",
    '  } catch {',
    "    $results += [pscustomobject]@{ path = [string]$p; ok = $false; error = [string]$_.Exception.Message }",
    '  }',
    '}',
    '@($results) | ConvertTo-Json -Compress',
  ].join('\n');

  const executable = process.env.SystemRoot
    ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe';
  const encoded = buildPowerShell(script);

  try {
    const result = await new Promise((resolve) => {
      let child;
      try {
        child = spawn(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (error) {
        resolve({ ok: false, error, stdout: '', stderr: '' });
        return;
      }
      let stdout = '';
      let stderr = '';
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        finish({ ok: false, timedOut: true, stdout, stderr });
      }, timeoutMs);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      child.on('error', (error) => finish({ ok: false, error, stdout, stderr }));
      child.on('close', (code) => finish({ ok: code === 0, code, stdout, stderr }));
    });

    if (result.timedOut) {
      return {
        ok: false,
        error: { code: 'TRASH_TIMEOUT', message: '移到回收站超时，未再执行其他删除。' },
        results: [],
      };
    }
    if (result.error) {
      return {
        ok: false,
        error: { code: 'TRASH_HELPER_FAILED', message: String(result.error.message || result.error) },
        results: [],
      };
    }
    let results;
    try {
      results = parseResult(result.stdout);
    } catch (error) {
      return {
        ok: false,
        error: { code: 'TRASH_HELPER_BAD_OUTPUT', message: String(error.message || error) },
        results: [],
      };
    }
    const failures = results.filter((item) => item && item.ok !== true);
    if (failures.length > 0) {
      const names = failures
        .map((item) => path.basename(String(item.path ?? '')))
        .filter(Boolean)
        .slice(0, 3)
        .join('、');
      return {
        ok: false,
        error: {
          code: 'TRASH_FAILED',
          message: `有 ${failures.length} 个文件未能移到回收站${names ? `（${names}${failures.length > 3 ? ' 等' : ''}）` : ''}，未再执行其他删除。`,
        },
        results,
      };
    }
    if (results.length !== paths.length) {
      return {
        ok: false,
        error: { code: 'TRASH_INCOMPLETE', message: '回收站助手没有返回完整结果，未再执行其他删除。' },
        results,
      };
    }
    return { ok: true, results };
  } finally {
    await fs.unlink(inputFile).catch(() => {});
  }
}
