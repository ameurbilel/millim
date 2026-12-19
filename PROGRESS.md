# PROGRESS.md

The agent reads this file at the start of every session and updates it after every task.
Plan: `docs/PLAN.md`. Rules: `RULES.md`.

## Current status

- Phase: 0 complete (0.1–0.4 done). Next phase: 1 (shared business logic).
- Last completed task: 0.4 (verified `.gitignore` coverage and `PROGRESS.md`)
- Next task: 1.1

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
- Done: `test` is now `vitest run` (no `--passWithNoTests`), new `lint` script `eslint .`, flat `eslint.config.mjs` (@eslint/js + typescript-eslint only, no Prettier, no other plugins), `tests/dummy.test.ts`.
- Check: `npm run typecheck && npm test && npm run lint` -> all three exit 0. typecheck runs both projects clean; vitest 5.1.2 reports 1 test file / 1 test passed; `eslint .` reports no problems. `eslint --debug` confirms 10 files are actually linted, and a deliberate unused variable in `src/` is reported as an error (probe file deleted).
- Versions added: eslint ^10.17.0, @eslint/js ^10.0.1, typescript-eslint ^8.76.0. eslint 9.39.5 was tried first and npm flagged it as unsupported, so it moved to the supported major.
- Lint scope confirmed by the human: `eslint .` with `ignores: ['out/', 'node_modules/', 'docs/']` is permanent. (An explicit glob would not work: `sh` treats `**` as `*`.)
- Next: 0.2 follow-up.

### 0.2 follow-up Tests use the node tsconfig (2026-12-19)
- Done: `tests/**/*` moved from `tsconfig.web.json` into `tsconfig.node.json`, so vitest files are typechecked with the node libs instead of DOM.
- Check: `npm run typecheck && npm test && npm run lint` -> all three exit 0; `eslint --debug` still lints 9 files.
- Next: 0.3.

### 0.3 Secure window and ping bridge (2026-12-19)
- Done: `BrowserWindow` keeps `contextIsolation: true`, `nodeIntegration: false` and now `sandbox: true`; main registers exactly one handler `ipcMain.handle('ping', () => 'pong')` in `registerIpcHandlers()` before `createWindow()`; preload exposes only `window.api.ping()` through `contextBridge`, typed `MillimApi` from `src/shared/types.ts`; `App.tsx` calls `window.api.ping()` in `useEffect` and renders the answer in `<p data-testid="ping-answer">`.
- Check: `npm run typecheck && npm test && npm run lint` -> all three exit 0 (vitest: 2 files / 4 tests). `npm run dev` (electron-vite, renderer on :5173) and `npx electron out/main/index.js` both render `document.body.innerText === "pong"`; `Object.keys(window.api) === ["ping"]`; `typeof window.require/process/module/ipcRenderer === "undefined"` in the renderer. Verified over CDP (`--remote-debugging-port`), because screen captures still only show the locked desktop session.
- `sandbox: true` works: the preload only needs `electron` (`contextBridge`, `ipcRenderer`) and electron-vite builds it as CJS with `externalizeDepsPlugin()`, so no Node builtin module is required in the sandboxed preload.
- New test `tests/types.test.ts` checks the shape of `window.api` without Electron: `expectTypeOf` assertions on `MillimApi`, its parameters and its `Promise<'pong'>` return type. They are enforced by `npm run typecheck` (tests/ is in `tsconfig.node.json`): temporarily changing `Pong` to `'ping'` produced `tests/types.test.ts(17,70): error TS2344` and the file was restored.
- Split (RULES.md 2 cap is 3 files, this task needed 5): 0.3a main process (window options + `ping` handler), 0.3b preload bridge + shared `MillimApi` type, 0.3c renderer call + type-shape test. Kept as one commit because the four sides only work together; `npm run dev` cannot show "pong" with a partial bridge.
- Next: 0.3 follow-up.

### 0.3 follow-up Drop the dummy test (2026-12-19)
- Done: deleted `tests/dummy.test.ts`; the vitest wiring is now proven by the real bridge test `tests/types.test.ts`.
- Check: `npm run typecheck && npm test && npm run lint` -> all three exit 0 (vitest: 1 file / 3 tests).
- Task-size policy confirmed by the human: the 3-file limit of RULES.md 2 is soft when one working slice genuinely needs more files (the reason stays recorded in the log entry); the ~150 changed-line cap is firm. Also confirmed: every `PROGRESS.md` edit ships in the commit it describes.
- Next: 0.4.

### 0.4 Verify setup files (2026-12-19)
- Done: verification only — `.gitignore` already covers `node_modules/`, `out/`, `dist/` (also `coverage/`, `*.log`, `.DS_Store`), and `PROGRESS.md` is current with every commit since `9900c55`. No code change was needed.
- Check: `git check-ignore -v` matches `node_modules/x` (line 1), `out/main/index.js` (line 2), `dist/x` (line 3); `git status --short` shows no untracked build output. `npm run typecheck && npm test && npm run lint` -> all three exit 0. Phase 0 is marked complete in `## Current status`.
- Next: 1.1.

## Open questions for the human

Write each `TODO(LEGAL)` or blocking question here, with the file and line where it appears.

- `docs/PLAN.md` now exists and provides the legal section. The question is resolved.

## Blocked tasks

If a check failed twice, write the task number, the error and what was tried.

- (none yet)
