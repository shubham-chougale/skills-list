# Skill Runner

Local web UI to browse and run Claude Code skills. Requires Node 18+ and the `claude` CLI on PATH.

    npm install        # first time only
    npm run dev        # then open http://127.0.0.1:5173

Single-process alternative: `npm start` (builds, then serves everything on http://127.0.0.1:4317).

Security: binds 127.0.0.1 only; checks Host and Origin; spawns `claude` with an args array (no shell);
only skills found on disk can run; default tools are Read/Glob/Grep; Edit/Write/Bash are per-run opt-ins;
never uses --dangerously-skip-permissions.
