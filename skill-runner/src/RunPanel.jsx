import React, { useEffect, useRef, useState } from 'react';
import { streamRun, postJson, renderMarkdown } from './api.js';
import FolderPicker from './FolderPicker.jsx';

// Pure reducer: fold one CLI stream-json event into the list of turns.
function applyEvent(turns, ev) {
  const t = turns.slice();
  const last = t[t.length - 1];
  if (!last || last.role !== 'assistant') return turns;
  const cur = { ...last, items: last.items.slice() };
  t[t.length - 1] = cur;
  const lastItem = () => cur.items[cur.items.length - 1];

  if (ev.type === 'stream_event') {
    const e = ev.event;
    if (e.type === 'content_block_start' && e.content_block?.type === 'text') cur.items.push({ kind: 'text', text: '' });
    if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
      if (lastItem()?.kind !== 'text') cur.items.push({ kind: 'text', text: '' });
      const li = { ...lastItem(), text: lastItem().text + e.delta.text };
      cur.items[cur.items.length - 1] = li;
      cur.streamed = true;
    }
  } else if (ev.type === 'assistant') {
    for (const b of ev.message?.content || []) {
      if (b.type === 'tool_use') cur.items.push({ kind: 'tool', name: b.name, input: b.input });
      if (b.type === 'text' && !cur.streamed) cur.items.push({ kind: 'text', text: b.text });
    }
  } else if (ev.type === 'system' && ev.subtype === 'permission_denied') {
    cur.items.push({ kind: 'denied', name: ev.tool_name, message: ev.message });
  } else if (ev.type === 'result') {
    cur.result = ev;
    if (ev.is_error || !cur.items.some((i) => i.kind === 'text')) cur.items.push({ kind: ev.is_error ? 'error' : 'text', text: ev.result || ev.subtype });
  } else if (ev.type === 'server_exit' && !cur.result) {
    cur.items.push({ kind: 'error', text: ev.error || ev.stderr || `claude exited with code ${ev.code}` });
  }
  return t;
}

function toolSummary(name, input = {}) {
  const v = input.file_path || input.path || input.pattern || input.command || input.url || '';
  return `${name}${v ? ' · ' + String(v).slice(0, 120) : ''}`;
}

const TOOL_NOTES = {
  Edit: 'modify existing files',
  Write: 'create or overwrite files',
  Bash: 'run arbitrary shell commands',
};

export default function RunPanel({ skill, project, info, onBusy }) {
  const [task, setTask] = useState('');
  const [cwd, setCwd] = useState(project || info.home);
  const [extra, setExtra] = useState([]);
  const [turns, setTurns] = useState([]);
  const [running, setRunning] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  const [followup, setFollowup] = useState('');
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef(null);
  const runIdRef = useRef(null);
  const outRef = useRef(null);
  const stick = useRef(true);

  useEffect(() => () => abortRef.current?.abort(), []); // closing the panel stops the run
  useEffect(() => { onBusy?.(running); }, [running]);
  useEffect(() => {
    const el = outRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [turns]);

  const start = async (text, isFollowup) => {
    setError('');
    stick.current = true;
    setTurns((p) => [...p, { role: 'user', text }, { role: 'assistant', items: [] }]);
    setRunning(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const body = { cwd, task: text, extraTools: extra, project: project || undefined };
    if (isFollowup) body.sessionId = sessionId;
    else { body.skill = skill.name; body.scope = skill.scope; }
    try {
      await streamRun(body, (ev) => {
        if (ev.type === 'server_run') runIdRef.current = ev.runId;
        if (ev.type === 'system' && ev.subtype === 'init') setSessionId(ev.session_id);
        if (ev.type === 'result' && ev.session_id) setSessionId(ev.session_id);
        setTurns((p) => applyEvent(p, ev));
      }, ctrl.signal);
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message);
    } finally {
      setRunning(false);
      runIdRef.current = null;
    }
  };

  const stop = async () => {
    const id = runIdRef.current;
    if (id) { try { await postJson('/api/stop', { runId: id }); } catch {} }
    setTurns((p) => {
      const t = p.slice(); const l = t[t.length - 1];
      if (l?.role === 'assistant' && !l.result) t[t.length - 1] = { ...l, items: [...l.items, { kind: 'error', text: 'Stopped by you.' }] };
      return t;
    });
  };

  const reset = () => { setTurns([]); setSessionId(null); setError(''); };
  const toggle = (t) => setExtra((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));

  return (
    <div className="run">
      <div className="run-config">
        <label className="field">
          <span>Working folder</span>
          <div className="path-row">
            <input value={cwd} onChange={(e) => setCwd(e.target.value)} spellCheck={false} disabled={running || !!sessionId} />
            <button className="btn" onClick={() => setPicking(true)} disabled={running || !!sessionId}>Browse…</button>
          </div>
        </label>

        <fieldset className="tools" disabled={running}>
          <legend>Tools for this run</legend>
          <label className="chip locked"><input type="checkbox" checked disabled /> Read</label>
          <label className="chip locked"><input type="checkbox" checked disabled /> Glob</label>
          <label className="chip locked"><input type="checkbox" checked disabled /> Grep</label>
          {info.optionalTools.map((t) => (
            <label key={t} className={'chip danger' + (extra.includes(t) ? ' on' : '')}>
              <input type="checkbox" checked={extra.includes(t)} onChange={() => toggle(t)} /> {t}
            </label>
          ))}
        </fieldset>
        {extra.length > 0 && (
          <div className="warn" role="alert">
            <strong>Careful:</strong> this run may {extra.map((t) => TOOL_NOTES[t]).join(', ')} in <code>{cwd}</code> with no further confirmation.
            {extra.includes('Bash') && <> Bash lets the model run any command your user account can run.</>}
            {' '}Applies to every message in this session.
          </div>
        )}

        {!sessionId && (
          <label className="field">
            <span>Task for <code>/{skill.name}</code></span>
            <textarea rows={3} value={task} onChange={(e) => setTask(e.target.value)} placeholder="Describe what you want the skill to do (optional for some skills)…"
              disabled={running} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !running) start(task, false); }} />
          </label>
        )}
        <div className="row">
          {!sessionId && <button className="btn primary" disabled={running || !cwd} onClick={() => start(task, false)}>▶ Run</button>}
          {running && <button className="btn stop" onClick={stop}>■ Stop</button>}
          {sessionId && !running && <button className="btn" onClick={reset}>New run</button>}
          {!running && !sessionId && <span className="muted small">Ctrl+Enter to run</span>}
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="output" ref={outRef} onScroll={(e) => { const el = e.target; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        {!turns.length && <p className="muted pad">Output will stream here.</p>}
        {turns.map((t, i) => t.role === 'user' ? (
          <div key={i} className="turn-user"><span>{i === 0 ? `/${skill.name}` : 'You'}</span>{t.text || <em className="muted">(no task text)</em>}</div>
        ) : (
          <div key={i} className="turn-ai">
            {t.items.map((it, j) => it.kind === 'text'
              ? <div key={j} className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(it.text) }} />
              : it.kind === 'tool' ? <div key={j} className="tool-chip">⚙ {toolSummary(it.name, it.input)}</div>
              : it.kind === 'denied' ? <div key={j} className="tool-chip denied">⛔ {it.name} blocked — not enabled for this run</div>
              : <div key={j} className="error">{it.text}</div>)}
            {running && i === turns.length - 1 && <span className="cursor" />}
            {t.result && <div className="meta">{(t.result.duration_ms / 1000).toFixed(1)}s · ${Number(t.result.total_cost_usd || 0).toFixed(3)}{t.result.num_turns ? ` · ${t.result.num_turns} turns` : ''}</div>}
          </div>
        ))}
      </div>

      {sessionId && (
        <form className="followup" onSubmit={(e) => { e.preventDefault(); const v = followup.trim(); if (v && !running) { setFollowup(''); start(v, true); } }}>
          <input value={followup} onChange={(e) => setFollowup(e.target.value)} disabled={running} placeholder={running ? 'Waiting for the response…' : 'Send a follow-up…'} />
          <button className="btn primary" disabled={running || !followup.trim()}>Send</button>
        </form>
      )}

      {picking && <FolderPicker start={cwd} title="Choose working folder" onPick={(p) => { setCwd(p); setPicking(false); }} onClose={() => setPicking(false)} />}
    </div>
  );
}
