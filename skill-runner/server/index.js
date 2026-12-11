import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { listSkills, findSkill, saveSkill } from './skills.js';
import { resolveClaude, buildArgs, startRun, stopRun, DEFAULT_TOOLS, OPTIONAL_TOOLS } from './runner.js';

const PORT = 4317;
const HOST = '127.0.0.1';
const DEV_PORT = 5173;
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only these Host / Origin values are accepted (blocks other websites and DNS rebinding).
const allowedHosts = new Set([PORT, DEV_PORT].flatMap((p) => [`127.0.0.1:${p}`, `localhost:${p}`]));
const allowedOrigins = new Set([...allowedHosts].map((h) => `http://${h}`));

const claudePath = resolveClaude();

function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, { 'Content-Type': isObj ? 'application/json' : 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) { reject(new Error('Body too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { reject(new Error('Invalid JSON')); } });
    req.on('error', reject);
  });
}

async function checkDir(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p)) return null;
  try { const st = await fs.stat(p); return st.isDirectory() ? path.resolve(p) : null; } catch { return null; }
}

async function handleApi(req, res, url) {
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /api/info') {
    return send(res, 200, { home: os.homedir(), platform: process.platform, claudeFound: !!claudePath, defaultTools: DEFAULT_TOOLS, optionalTools: OPTIONAL_TOOLS });
  }

  if (route === 'GET /api/skills') {
    const proj = url.searchParams.get('project');
    let projectDir = null;
    if (proj) { projectDir = await checkDir(proj); if (!projectDir) return send(res, 400, { error: 'Project folder not found' }); }
    const skills = (await listSkills(projectDir)).map(({ file, ...s }) => s);
    return send(res, 200, { skills });
  }

  if (route === 'POST /api/skills/upload') {
    const b = await readJson(req);
    const scope = b.scope == null ? 'personal' : b.scope;
    let projectDir = null;
    if (scope === 'project') {
      projectDir = await checkDir(b.project ?? b.projectDir);
      if (!projectDir) return send(res, 400, { error: 'Project folder not found' });
    }
    try {
      const saved = await saveSkill({ content: b.content, scope, projectDir, overwrite: b.overwrite === true });
      return send(res, 200, { name: saved.name, scope: saved.scope });
    } catch (e) {
      return send(res, 400, { error: e.message || 'Could not save skill' });
    }
  }

  if (route === 'GET /api/skill') {
    const projectDir = url.searchParams.get('project') ? await checkDir(url.searchParams.get('project')) : null;
    const skill = await findSkill(url.searchParams.get('name'), url.searchParams.get('scope'), projectDir);
    if (!skill) return send(res, 404, { error: 'Skill not found' });
    return send(res, 200, { name: skill.name, scope: skill.scope, content: await fs.readFile(skill.file, 'utf8') });
  }

  if (route === 'GET /api/folders') {
    const dir = (await checkDir(url.searchParams.get('path') || os.homedir()));
    if (!dir) return send(res, 400, { error: 'Not a folder' });
    let entries = [];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch (e) { return send(res, 400, { error: e.code || 'Cannot read folder' }); }
    const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => e.name).sort((a, b) => a.localeCompare(b));
    const parent = path.dirname(dir);
    return send(res, 200, { path: dir, parent: parent === dir ? null : parent, dirs });
  }

  if (route === 'POST /api/run') {
    if (!claudePath) return send(res, 500, { error: 'claude executable not found on PATH' });
    const b = await readJson(req);
    const cwd = await checkDir(b.cwd);
    if (!cwd) return send(res, 400, { error: 'Working folder not found' });
    if (typeof b.task !== 'string' || b.task.length > 20000) return send(res, 400, { error: 'Invalid task' });

    const tools = [...DEFAULT_TOOLS, ...OPTIONAL_TOOLS.filter((t) => Array.isArray(b.extraTools) && b.extraTools.includes(t))];
    let prompt, sessionId = null, addDir = null;
    if (b.sessionId) {
      // follow-up: plain text only, so it cannot invoke arbitrary slash commands
      if (!UUID.test(b.sessionId)) return send(res, 400, { error: 'Invalid session id' });
      if (b.task.trim().startsWith('/')) return send(res, 400, { error: 'Follow-ups cannot start with "/"' });
      if (!b.task.trim()) return send(res, 400, { error: 'Empty message' });
      prompt = b.task; sessionId = b.sessionId;
      if (b.project) addDir = await checkDir(b.project);
    } else {
      const projectDir = b.project ? await checkDir(b.project) : null;
      const skill = await findSkill(b.skill, b.scope, projectDir);
      if (!skill) return send(res, 400, { error: 'Unknown skill (only skills found on disk can run)' });
      if (!/^[A-Za-z0-9._-]+$/.test(skill.name)) return send(res, 400, { error: 'Unsupported skill name' });
      prompt = `/${skill.name} ${b.task}`.trimEnd();
      // project skills are only auto-discovered from the cwd; add the project dir if cwd differs
      if (skill.scope === 'project' && projectDir && projectDir !== cwd) addDir = projectDir;
    }

    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const write = (obj) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`); };
    const run = startRun({
      claudePath, cwd, args: buildArgs({ prompt, sessionId, tools, addDir }),
      onEvent: (ev) => write(ev),
      onExit: (info) => { write({ type: 'server_exit', ...info }); res.end(); },
    });
    write({ type: 'server_run', runId: run.id, tools });
    res.on('close', () => run.stop()); // browser went away -> stop the process
    return;
  }

  if (route === 'POST /api/stop') {
    const b = await readJson(req);
    return send(res, 200, { stopped: typeof b.runId === 'string' && stopRun(b.runId) });
  }

  return send(res, 404, { error: 'Not found' });
}

async function serveStatic(res, url) {
  const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const file = path.join(DIST, rel);
  if (!file.startsWith(DIST)) return send(res, 403, 'Forbidden');
  try {
    const data = await fs.readFile(file);
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
    return send(res, 200, data, { 'Content-Type': (types[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8' });
  } catch {
    return send(res, 404, 'Not found (run "npm run build" for the production UI, or use "npm run dev")');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (!allowedHosts.has(req.headers.host || '')) return send(res, 403, { error: 'Bad host' });
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.has(origin)) return send(res, 403, { error: 'Forbidden origin' });
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      if (req.method === 'POST') {
        if (!origin) return send(res, 403, { error: 'Origin required' });
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'JSON only' });
      } else if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
      return await handleApi(req, res, url);
    }
    if (req.method !== 'GET') return send(res, 405, 'Method not allowed');
    return await serveStatic(res, url);
  } catch (e) {
    if (!res.headersSent) send(res, 500, { error: e.message });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Skill Runner API on http://${HOST}:${PORT}  (claude: ${claudePath || 'NOT FOUND'})`);
});
