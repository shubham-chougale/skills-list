import React, { useEffect, useMemo, useState } from 'react';
import { getJson, renderMarkdown, splitFrontmatter } from './api.js';
import FolderPicker from './FolderPicker.jsx';
import RunPanel from './RunPanel.jsx';
import UploadSkill from './UploadSkill.jsx';

export default function App() {
  const [info, setInfo] = useState(null);
  const [skills, setSkills] = useState([]);
  const [project, setProject] = useState(() => localStorage.getItem('project') || '');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState(null);       // selected skill
  const [tab, setTab] = useState('skill');
  const [doc, setDoc] = useState(null);
  const [picking, setPicking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => { getJson('/api/info').then(setInfo).catch((e) => setErr(e.message)); }, []);
  useEffect(() => {
    getJson('/api/skills' + (project ? `?project=${encodeURIComponent(project)}` : ''))
      .then((j) => { setSkills(j.skills); setErr(''); })
      .catch((e) => { setErr(e.message); setSkills([]); });
  }, [project, reload]);
  useEffect(() => { project ? localStorage.setItem('project', project) : localStorage.removeItem('project'); }, [project]);

  useEffect(() => {
    if (!open) return;
    setDoc(null);
    getJson(`/api/skill?name=${encodeURIComponent(open.name)}&scope=${open.scope}` + (project ? `&project=${encodeURIComponent(project)}` : ''))
      .then(setDoc).catch((e) => setDoc({ content: `**Error:** ${e.message}` }));
  }, [open, project]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills.filter((s) => (filter === 'all' || s.scope === filter) && (!q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)));
  }, [skills, query, filter]);

  const close = () => {
    if (busy && !confirm('A run is in progress. Closing will stop it. Close anyway?')) return;
    setOpen(null); setBusy(false);
  };
  const openSkill = (s, t = 'skill') => { if (open && busy) return; setOpen(s); setTab(t); };

  const counts = { all: skills.length, personal: skills.filter((s) => s.scope === 'personal').length, project: skills.filter((s) => s.scope === 'project').length };
  const parts = doc ? splitFrontmatter(doc.content) : null;

  return (
    <div className="app">
      <header className="top">
        <div>
          <h1>Skill Runner</h1>
          <p className="sub">Browse and run your Claude Code skills · local only</p>
        </div>
        <div className="project">
          <span className="label">Project folder</span>
          <div className="path-row">
            <code className="proj-path" title={project}>{project || 'none selected'}</code>
            <button className="btn" onClick={() => setPicking(true)}>Choose…</button>
            {project && <button className="btn" onClick={() => setProject('')}>Clear</button>}
          </div>
        </div>
      </header>

      <div className="toolbar">
        <input className="search" placeholder="Search skills by name or description…" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
        <div className="seg">
          {['all', 'personal', 'project'].map((f) => (
            <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f} <i>{counts[f]}</i></button>
          ))}
        </div>
        <button className="btn" onClick={() => setUploading(true)}>⬆ Upload skill</button>
      </div>

      {err && <p className="error">{err}</p>}
      {info && !info.claudeFound && <p className="error">The <code>claude</code> executable was not found on PATH — browsing works, running will not.</p>}

      <main className="grid">
        {shown.map((s) => (
          <article key={s.scope + s.folder} className="card" tabIndex={0} onClick={() => openSkill(s)} onKeyDown={(e) => e.key === 'Enter' && openSkill(s)}>
            <div className="card-head">
              <h2>{s.name}</h2>
              <span className={'badge ' + s.scope}>{s.scope}</span>
            </div>
            <p>{s.description || <em className="muted">No description</em>}</p>
            <button className="btn small" onClick={(e) => { e.stopPropagation(); openSkill(s, 'run'); }}>▶ Run</button>
          </article>
        ))}
        {!shown.length && <p className="muted pad">{skills.length ? 'No skills match.' : 'No skills found.'}</p>}
      </main>

      {open && info && (
        <>
          <div className="scrim" onClick={close} />
          <aside className="drawer">
            <div className="drawer-head">
              <div>
                <h2>/{open.name}</h2>
                <span className={'badge ' + open.scope}>{open.scope}</span>
              </div>
              <button className="btn" onClick={close}>Close ✕</button>
            </div>
            <div className="tabs">
              <button className={tab === 'skill' ? 'on' : ''} onClick={() => setTab('skill')}>SKILL.md</button>
              <button className={tab === 'run' ? 'on' : ''} onClick={() => setTab('run')}>Run{busy ? ' ●' : ''}</button>
            </div>
            <div className="drawer-body">
              <div style={{ display: tab === 'skill' ? 'block' : 'none' }}>
                {!parts ? <p className="muted pad">Loading…</p> : <>
                  {parts.front && <pre className="front">{parts.front}</pre>}
                  <div className="md doc" dangerouslySetInnerHTML={{ __html: renderMarkdown(parts.body) }} />
                </>}
              </div>
              <div style={{ display: tab === 'run' ? 'block' : 'none', height: '100%' }}>
                <RunPanel key={open.scope + open.name} skill={open} project={project} info={info} onBusy={setBusy} />
              </div>
            </div>
          </aside>
        </>
      )}

      {uploading && <UploadSkill project={project} onClose={() => setUploading(false)} onDone={() => { setUploading(false); setReload((n) => n + 1); }} />}

      {picking && <FolderPicker start={project || info?.home} title="Choose project folder (its .claude/skills will be read)" onPick={(p) => { setProject(p); setPicking(false); }} onClose={() => setPicking(false)} />}
    </div>
  );
}
