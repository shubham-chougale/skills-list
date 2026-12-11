import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Find the real claude executable so we can spawn it without a shell.
export function resolveClaude() {
  const exts = process.platform === 'win32' ? ['.exe'] : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const ext of exts) {
      const p = path.join(dir, 'claude' + ext);
      try { if (fs.statSync(p).isFile()) return p; } catch {}
    }
  }
  return null;
}

export const DEFAULT_TOOLS = ['Read', 'Glob', 'Grep'];
export const OPTIONAL_TOOLS = ['Edit', 'Write', 'Bash'];
const runs = new Map();

export function buildArgs({ prompt, sessionId, tools, addDir }) {
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-mode', 'default',
    `--allowedTools=${tools.join(',')}`,
  ];
  if (sessionId) args.push('--resume', sessionId);
  if (addDir) args.push('--add-dir', addDir);
  // "--" so a prompt beginning with "-" can never be parsed as a flag.
  args.push('--', prompt);
  return args;
}

// Spawns claude and calls onEvent(obj) for each stream-json line. Returns { id, stop }.
export function startRun({ claudePath, cwd, args, onEvent, onExit }) {
  const id = crypto.randomUUID();
  const child = spawn(claudePath, args, { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  runs.set(id, child);
  let buf = '';
  let errBuf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try { onEvent(JSON.parse(line)); } catch { onEvent({ type: 'raw', text: line }); }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (c) => { errBuf = (errBuf + c).slice(-4000); });
  child.on('error', (e) => { runs.delete(id); onExit({ code: null, error: e.message, stderr: errBuf }); });
  child.on('close', (code, signal) => {
    if (buf.trim()) { try { onEvent(JSON.parse(buf)); } catch {} }
    runs.delete(id);
    onExit({ code, signal, stderr: errBuf });
  });
  return { id, stop: () => stopRun(id) };
}

export function stopRun(id) {
  const child = runs.get(id);
  if (!child) return false;
  if (process.platform === 'win32') {
    // kill the whole process tree; taskkill is invoked directly, no shell.
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
  return true;
}
