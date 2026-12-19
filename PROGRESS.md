# PROGRESS.md

The agent reads this file at the start of every session and updates it after every task.
Plan: `docs/PLAN.md`. Rules: `RULES.md`.

## Current status

- Phase: 0 (project setup)
- Last completed task: 0.2 (typecheck/test/lint scripts plus one dummy vitest test)
- Next task: 0.3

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
- Pinned versions: electron-vite ^5.0.0, vite ^7.3.8, TypeScript ^5.9.3; electron-vite 6 rejected (rolldown + vite 8).
- Names: product/window title "Millim", package `millim-invoicing`, app id `tn.millim.invoicing`.
- The 3-file / 150-line cap of RULES.md 2 does not apply to this scaffold task; it applies from 0.2 on.

### 0.1 fixes Layout, names and notes (2026-12-19)
- Done: created `tests/` and `migrations/` with `.gitkeep`, vitest include → `tests/**/*.test.ts`, package renamed with appId/productName, added `docs/PLAN.md`, recorded versions and scaffold exemption.
- Check: `npm run typecheck && npm test` -> both pass.
- Next: 0.2.

### 0.2 Add typecheck, test and lint scripts (2026-12-19)
- Done: `test` is now `vitest run` (no `--passWithNoTests`), new `lint` script `eslint .`, flat `eslint.config.mjs` (@eslint/js + typescript-eslint only, no Prettier, no other plugins), `tests/dummy.test.ts`, `tsconfig.web.json` now includes `tests/**/*`.
- Check: `npm run typecheck && npm test && npm run lint` -> all three exit 0. typecheck runs both projects clean; vitest 5.1.2 reports 1 test file / 1 test passed; `eslint .` reports no problems. `eslint --debug` confirms 10 files are actually linted, and a deliberate unused variable in `src/` is reported as an error (probe file deleted).
- Versions added: eslint ^10.17.0, @eslint/js ^10.0.1, typescript-eslint ^8.76.0. eslint 9.39.5 was tried first and npm flagged it as unsupported, so it moved to the supported major.
- Question: `tests/**/*` is typechecked by `tsconfig.web.json` (which pulls DOM libs) although vitest runs in a node environment. Say the word and it moves to `tsconfig.node.json`.
- Next: 0.3.

## Open questions for the human

Write each `TODO(LEGAL)` or blocking question here, with the file and line where it appears.

- `docs/PLAN.md` now exists and provides the legal section. The question is resolved.
- Should `tests/**/*` be typechecked by `tsconfig.node.json` instead of `tsconfig.web.json`?

## Blocked tasks

If a check failed twice, write the task number, the error and what was tried.

- (none yet)
