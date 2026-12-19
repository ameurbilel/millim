# PROGRESS.md

The agent reads this file at the start of every session and updates it after every task.
Plan: `docs/PLAN.md`. Rules: `RULES.md`.

## Current status

- Phase: 0 (project setup)
- Last completed task: 0.1 (scaffold with electron-vite)
- Next task: 0.2 — blocked on a missing docs/PLAN.md (see Open questions)

## Log

Add one entry per finished task, newest at the bottom. Format:

```
### <task number> <title> (<date>)
- Done: <what was changed, in one line>
- Check: <command run and result>
- Next: <next task number>
```

### 0.1 Scaffold the project with electron-vite (2026-12-19)
- Done: electron-vite 5 + React 19 + TypeScript 5.9 scaffold: src/main, src/preload, src/renderer, src/shared, three tsconfigs, electron.vite.config.ts, vitest.config.ts, .gitignore.
- Check: `npm run typecheck && npm test` -> both pass (no tests yet, `--passWithNoTests`); `npm run build` emits out/main, out/preload, out/renderer; `npm run dev` starts vite on :5173 and launches Electron (KWin reported window "Millim", 1024x748, pid 28553).
- Note: the desktop session was locked, so screen captures show the lock screen. The window itself was verified from inside Electron: KWin reported it (`caption: Millim`, 1024x748) and `webContents.capturePage()` returned 708608/708608 pixels of pure white with an empty `document.body.innerText`.

## Open questions for the human

Write each `TODO(LEGAL)` or blocking question here, with the file and line where it appears.


- `docs/PLAN.md` does not exist (the `docs/` directory is empty). Task 0.1 used the layout implied by RULES.md (src/main, src/preload, src/renderer, src/shared, shared/tax-rules.ts). Please provide docs/PLAN.md before 0.2 — its legal section is REQUIRED for tax rates and invoice fields (RULES.md rule 4).

## Blocked tasks

If a check failed twice, write the task number, the error and what was tried.

- (none yet)
