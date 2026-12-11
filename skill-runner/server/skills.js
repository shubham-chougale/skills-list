import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export const PERSONAL_DIR = path.join(os.homedir(), '.claude', 'skills');

const MAX_SKILL_BYTES = 256 * 1024;
const SKILL_NAME_PATTERN = /^[a-z0-9-]+$/;

// Minimal frontmatter parser: handles key: value, quoted values, and >/| block scalars.
export function parseFrontmatter(text) {
  const m = text.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: text };
  const lines = m[1].split(/\r?\n/);
  const data = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, raw] = kv;
    let val = raw.trim();
    if (/^[>|][+-]?$/.test(val)) {
      const folded = val[0] === '>';
      const parts = [];
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || lines[i + 1] === '')) parts.push(lines[++i].trim());
      val = parts.join(folded ? ' ' : '\n').trim();
    } else if (val === '' ) {
      const parts = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) parts.push(lines[++i].trim());
      val = parts.join(' ');
    } else if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    data[key] = val;
  }
  return { data, body: text.slice(m[0].length) };
}

async function scanDir(root, scope) {
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory() && !e.isSymbolicLink()) continue;
    const file = path.join(root, e.name, 'SKILL.md');
    let text;
    try { text = await fs.readFile(file, 'utf8'); } catch { continue; }
    const { data } = parseFrontmatter(text);
    out.push({
      name: data.name || e.name,
      folder: e.name,
      description: data.description || '',
      scope,
      file,
    });
  }
  return out;
}

export async function listSkills(projectDir) {
  const personal = await scanDir(PERSONAL_DIR, 'personal');
  const project = projectDir ? await scanDir(path.join(projectDir, '.claude', 'skills'), 'project') : [];
  return [...project, ...personal].sort((a, b) => a.name.localeCompare(b.name));
}

export async function findSkill(name, scope, projectDir) {
  const all = await listSkills(projectDir);
  return all.find((s) => s.name === name && (!scope || s.scope === scope)) || null;
}

// Save a SKILL.md file into the personal or project skills directory.
// All validation happens before any filesystem mutation.
export async function saveSkill({ content, scope, projectDir, personalBaseDir, overwrite } = {}) {
  if (typeof content !== 'string') {
    throw new Error('Invalid content: SKILL.md content must be a UTF-8 string');
  }

  const byteLength = Buffer.byteLength(content, 'utf8');
  if (byteLength > MAX_SKILL_BYTES) {
    throw new Error(`SKILL.md must not exceed 256 KB (got ${byteLength} bytes)`);
  }

  const { data } = parseFrontmatter(content);
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name) {
    throw new Error('Invalid frontmatter: a skill name is required');
  }
  if (!SKILL_NAME_PATTERN.test(name)) {
    throw new Error(`Invalid skill name "${name}": use only lowercase letters, digits, and hyphens`);
  }

  const resolvedScope = scope == null ? 'personal' : scope;
  if (resolvedScope !== 'personal' && resolvedScope !== 'project') {
    throw new Error(`Invalid scope "${resolvedScope}": expected "personal" or "project"`);
  }

  let root;
  if (resolvedScope === 'project') {
    if (typeof projectDir !== 'string' || !projectDir.trim() || !path.isAbsolute(projectDir)) {
      throw new Error('Invalid projectDir: project scope requires an absolute project directory path');
    }
    root = path.join(projectDir, '.claude', 'skills');
  } else {
    if (personalBaseDir != null && typeof personalBaseDir !== 'string') {
      throw new Error('Invalid personalBaseDir: expected a directory path string');
    }
    root = personalBaseDir == null ? PERSONAL_DIR : path.join(personalBaseDir, '.claude', 'skills');
  }

  const dir = path.join(root, name);
  const target = path.join(dir, 'SKILL.md');

  if (overwrite !== true) {
    let exists = false;
    try {
      await fs.stat(target);
      exists = true;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    if (exists) {
      throw new Error(`Skill "${name}" already exists at ${target}`);
    }
  }

  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(target, content, 'utf8');
  return { name, scope: resolvedScope };
}
