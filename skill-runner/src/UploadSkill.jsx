import React, { useState } from 'react';
import { postJson } from './api.js';

const MAX_BYTES = 256 * 1024;

export default function UploadSkill({ project, onDone, onClose }) {
  const [content, setContent] = useState('');
  const [fileName, setFileName] = useState('');
  const [scope, setScope] = useState('personal');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [exists, setExists] = useState(false);

  const onFile = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setErr(''); setExists(false);
    if (f.size > MAX_BYTES) { setErr('SKILL.md must not exceed 256 KB'); return; }
    setFileName(f.name);
    setContent(await f.text());
  };

  const save = async (overwrite = false) => {
    setSaving(true); setErr('');
    try {
      const r = await postJson('/api/skills/upload', { content, scope, project: scope === 'project' ? project : undefined, overwrite });
      onDone(r);
    } catch (e) {
      setExists(/already exists/.test(e.message));
      setErr(e.message);
    } finally { setSaving(false); }
  };

  const noProject = scope === 'project' && !project;

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Upload a skill</h3>
        <p className="muted">Choose a <code>SKILL.md</code> file. Its frontmatter <code>name</code> becomes the skill folder name.</p>
        <input type="file" accept=".md,text/markdown,text/plain" onChange={onFile} />
        {fileName && <p className="muted">{fileName} · {content.length} chars</p>}
        <div className="seg" style={{ margin: '12px 0' }}>
          {['personal', 'project'].map((s) => (
            <button key={s} className={scope === s ? 'on' : ''} onClick={() => { setScope(s); setExists(false); setErr(''); }}>{s}</button>
          ))}
        </div>
        {scope === 'project' && <p className="muted">{project ? <>Saves into <code>{project}</code></> : 'Select a project folder first.'}</p>}
        {err && <p className="error">{err}</p>}
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          {exists && <button className="btn" disabled={saving} onClick={() => save(true)}>Overwrite</button>}
          <button className="btn primary" disabled={!content || saving || noProject} onClick={() => save(false)}>{saving ? 'Saving…' : 'Upload'}</button>
        </div>
      </div>
    </div>
  );
}
