import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export const PERSONAL_DIR = path.join(os.homedir(), '.claude', 'skills');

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
