import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import * as skillsModule from '../server/skills.js';

const saveSkill = skillsModule.saveSkill;

async function tmpDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'skill-upload-'));
}

async function exists(p) {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

test('AC-1 personal scope saves the SKILL.md byte-identically under <personalBaseDir>/.claude/skills/<name>/SKILL.md', async () => {
  assert.equal(typeof saveSkill, 'function', 'server/skills.js must export a saveSkill function');
  const personalBaseDir = await tmpDir();
  const projectDir = await tmpDir();
  const content = '---\nname: my-skill\ndescription: A test skill\n---\n\nBody text\n';

  const result = await saveSkill({ content, scope: 'personal', projectDir, personalBaseDir });

  assert.deepEqual(result, { name: 'my-skill', scope: 'personal' });
  const saved = path.join(personalBaseDir, '.claude', 'skills', 'my-skill', 'SKILL.md');
  assert.equal(await fs.readFile(saved, 'utf8'), content);
});

test('AC-2 project scope saves the SKILL.md byte-identically under <projectDir>/.claude/skills/<name>/SKILL.md', async () => {
  assert.equal(typeof saveSkill, 'function', 'server/skills.js must export a saveSkill function');
  const personalBaseDir = await tmpDir();
  const projectDir = await tmpDir();
  const content = '---\nname: project-skill\n---\n\nBody\n';

  const result = await saveSkill({ content, scope: 'project', projectDir, personalBaseDir });

  assert.deepEqual(result, { name: 'project-skill', scope: 'project' });
  const saved = path.join(projectDir, '.claude', 'skills', 'project-skill', 'SKILL.md');
  assert.equal(await fs.readFile(saved, 'utf8'), content);
});

test('AC-3 invalid skill names are rejected and nothing is written under the personal skills dir', async () => {
  assert.equal(typeof saveSkill, 'function', 'server/skills.js must export a saveSkill function');
  const personalBaseDir = await tmpDir();
  const projectDir = await tmpDir();
  const skillsDir = path.join(personalBaseDir, '.claude', 'skills');

  for (const bad of ['My-Skill', 'my skill', '..', 'a/b', 'a\\b']) {
    const content = `---\nname: ${bad}\n---\n\nBody\n`;
    await assert.rejects(
      () => saveSkill({ content, scope: 'personal', projectDir, personalBaseDir }),
      (err) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /name/i);
        return true;
      },
      `expected name "${bad}" to be rejected`
    );
  }

  assert.equal(await exists(skillsDir), false, 'no skills dir should be created');
});

test('AC-4 missing frontmatter or missing name is rejected and no file is written', async () => {
  assert.equal(typeof saveSkill, 'function', 'server/skills.js must export a saveSkill function');
  const personalBaseDir = await tmpDir();
  const projectDir = await tmpDir();
  const skillsDir = path.join(personalBaseDir, '.claude', 'skills');

  for (const content of ['No frontmatter here', '---\ndescription: Missing name\n---\n\nBody\n']) {
    await assert.rejects(
      () => saveSkill({ content, scope: 'personal', projectDir, personalBaseDir }),
      (err) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /frontmatter/i);
        assert.match(err.message, /name/i);
        return true;
      },
      'expected missing frontmatter/name to be rejected'
    );
  }

  assert.equal(await exists(skillsDir), false, 'no skills dir should be created');
});

test('AC-5 a SKILL.md larger than 256 KB is rejected and no file is written', async () => {
  assert.equal(typeof saveSkill, 'function', 'server/skills.js must export a saveSkill function');
  const personalBaseDir = await tmpDir();
  const projectDir = await tmpDir();
  const skillsDir = path.join(personalBaseDir, '.claude', 'skills');
  const head = '---\nname: big-skill\n---\n\n';
  const content = head + 'x'.repeat(256 * 1024 + 1 - head.length);
  assert.equal(Buffer.byteLength(content, 'utf8'), 256 * 1024 + 1);

  await assert.rejects(
    () => saveSkill({ content, scope: 'personal', projectDir, personalBaseDir }),
    (err) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /256\s*KB/i);
      return true;
    },
    'expected oversized SKILL.md to be rejected'
  );

  assert.equal(await exists(skillsDir), false, 'no skills dir should be created');
});

test('AC-6 a duplicate skill is rejected without overwrite and the existing file is unchanged', async () => {
  assert.equal(typeof saveSkill, 'function', 'server/skills.js must export a saveSkill function');
  const personalBaseDir = await tmpDir();
  const projectDir = await tmpDir();
  const existing = path.join(personalBaseDir, '.claude', 'skills', 'dup-skill', 'SKILL.md');
  await fs.mkdir(path.dirname(existing), { recursive: true });
  await fs.writeFile(existing, '---\nname: dup-skill\n---\n\nOriginal\n', 'utf8');

  await assert.rejects(
    () => saveSkill({ content: '---\nname: dup-skill\n---\n\nReplacement\n', scope: 'personal', projectDir, personalBaseDir }),
    (err) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /already exists/i);
      return true;
    },
    'expected duplicate skill to be rejected'
  );

  assert.equal(await fs.readFile(existing, 'utf8'), '---\nname: dup-skill\n---\n\nOriginal\n');
});

test('AC-7 overwrite true replaces an existing skill with the same name and scope', async () => {
  assert.equal(typeof saveSkill, 'function', 'server/skills.js must export a saveSkill function');
  const personalBaseDir = await tmpDir();
  const projectDir = await tmpDir();
  const existing = path.join(personalBaseDir, '.claude', 'skills', 'dup-skill', 'SKILL.md');
  await fs.mkdir(path.dirname(existing), { recursive: true });
  await fs.writeFile(existing, '---\nname: dup-skill\n---\n\nOriginal\n', 'utf8');

  const result = await saveSkill({
    content: '---\nname: dup-skill\n---\n\nReplacement\n',
    scope: 'personal',
    projectDir,
    personalBaseDir,
    overwrite: true,
  });

  assert.deepEqual(result, { name: 'dup-skill', scope: 'personal' });
  assert.equal(await fs.readFile(existing, 'utf8'), '---\nname: dup-skill\n---\n\nReplacement\n');
});
