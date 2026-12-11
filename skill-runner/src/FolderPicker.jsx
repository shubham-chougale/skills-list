import React, { useEffect, useState } from 'react';
import { getJson } from './api.js';

export default function FolderPicker({ start, title, onPick, onClose }) {
  const [state, setState] = useState(null);
  const [err, setErr] = useState('');
  const [typed, setTyped] = useState(start || '');

  const load = async (p) => {
    try {
      const j = await getJson('/api/folders' + (p ? `?path=${encodeURIComponent(p)}` : ''));
      setState(j); setTyped(j.path); setErr('');
    } catch (e) { setErr(e.message); }
  };
  useEffect(() => { load(start); /* eslint-disable-next-line */ }, []);

  const join = (d) => state.path.replace(/[\\/]$/, '') + (state.path.includes('\\') ? '\\' : '/') + d;

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <form className="path-row" onSubmit={(e) => { e.preventDefault(); load(typed); }}>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} />
          <button type="submit" className="btn">Go</button>
        </form>
        {err && <p className="error">{err}</p>}
        {state && (
          <ul className="folder-list">
            {state.parent && <li><button onClick={() => load(state.parent)}>↑ ..</button></li>}
            {state.dirs.map((d) => <li key={d}><button onClick={() => load(join(d))}>▸ {d}</button></li>)}
            {!state.dirs.length && <li className="muted pad">No subfolders</li>}
          </ul>
        )}
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!state} onClick={() => onPick(state.path)}>Use this folder</button>
        </div>
      </div>
    </div>
  );
}
