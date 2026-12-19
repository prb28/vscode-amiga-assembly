# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

VS Code extension `prb28.amiga-assembly`: Motorola 68000 / Amiga assembly language support (syntax, formatting, hover docs, completion, definitions/references, VASM/VLINK build, ADF disk generation) plus a debugger that drives FS-UAE / WinUAE (via the `uae-dap` npm package) or Copperline.

## Commands

```sh
npm ci                  # install
npm run webpack         # dev bundle: src/extension.ts -> dist/extension.js (what the extension actually loads)
npm run webpack-dev     # same, watch mode
npm run test-compile    # tsc -p ./ (-> out/) AND webpack; required before running tests
npm test                # node ./out/test/runTest.js: downloads VS Code stable and runs all tests inside it
npm run lint            # eslint; output goes to lint-report.json (JSON), not the console
npm run package         # vsce package -> .vsix
```

- Tests are Mocha (bdd) + chai + ts-mockito running **inside a VS Code Extension Host** (`@vscode/test-electron`), so they cannot be run with plain `mocha`. The runner ([src/test/suite/index.ts](src/test/suite/index.ts)) picks up every `out/test/**/*.test.js` and writes `test-results.xml` (xunit) in the repo root.
- No grep/filter option exists in the runner. To run a single test/suite, temporarily use `describe.only`/`it.only` (the ESLint `mocha-no-only` plugin will flag it — remove before committing), then `npm run test-compile && npm test`.
- From a terminal inside VS Code (including Claude Code's), `ELECTRON_RUN_AS_NODE` is inherited and the test VS Code fails to start with `bad option: --extensionTestsPath...`: run `env -u ELECTRON_RUN_AS_NODE npm test`.
- The editor-driven suites ("Global Extension Tests": calc, formula commands) are occasionally flaky; re-run before investigating a failure there.
- On Linux headless, wrap tests with `xvfb-run` (as CI does). Set `DISABLE_COVERAGE=true` to skip coverage.
- The emulator integration suites ([src/test/integration.test.ts](src/test/integration.test.ts) for WinUAE, Windows only, and [src/test/integrationfsuae.test.ts](src/test/integrationfsuae.test.ts) for FS-UAE) run only with `UAE_INTEGRATION=1`; they use the emulators bundled with `uae-dap` (AROS ROM, no Kickstart needed). CI sets it on Linux/macOS, and on Windows only for a manual run with the `uae_windows` input. The Copperline suite ([src/test/copperlineIntegration.test.ts](src/test/copperlineIntegration.test.ts)) runs only with `COPPERLINE_INTEGRATION=1`, with `copperline` / `copperline-ctl` on the PATH or set in `COPPERLINE_BIN` / `COPPERLINE_CTL`. The WinUAE 6.1 suite ([src/test/winuae6Integration.test.ts](src/test/winuae6Integration.test.ts)) runs only with `WINUAE6_BIN=<path of WinUAE 6.1 or later>`; CI sets it on Linux and macOS.
- `.vscode/launch.json` has "Launch Extension", "Launch Extension (Example Workspace)" (opens `resources/examples/vscode-amiga-wks-example`), and "Extension Tests" configurations.
- CI ([.github/workflows/main.yml](.github/workflows/main.yml)) runs `npm ci && npm run test-compile && npm test` on Linux/macOS/Windows with Node 24.
- Publishing (VS Code Marketplace and Open VSX) is done by [.github/workflows/publish.yml](.github/workflows/publish.yml) when a GitHub release is published (not when a draft is saved), with Trusted Publishing (OIDC, no stored token). The release tag must be the `package.json` version (no `v` prefix: `1.9.2`), and the release's pre-release flag selects the pre-release channel. After both publications, it attaches the `.vsix` to the release and, if its notes are empty, fills them with the `CHANGELOG.md` section of the version. Running the workflow by hand is a dry run: it only builds the `.vsix`. A pre-release cannot become stable: a stable version is published under a higher version number, with a release not marked as pre-release. The version number is set by hand in `package.json` (then `npm install --package-lock-only`). The Trusted Publishing policies name `publish.yml`: do not rename it.
- `vsce` packages every file not listed in [.vscodeignore](.vscodeignore), including files ignored by git: add local build outputs and emulator files there, or a `.vsix` built locally ships them.

## Architecture

**Entry point & state.** [src/extension.ts](src/extension.ts) `activate()` registers every provider/command. A singleton `ExtensionState` lazily owns shared services (VASM compiler, disassembler, definition handler, documentation manager, language model, diagnostics, output channel, build/tmp dirs). Other modules reach it via `ExtensionState.getCurrent()`, which fetches it through the extension's exported API (`getState()`); tests use the same path and can override things like `forceBuildDir()` / `setWorkspaceRootDir()`.

**Language model is derived from the grammar.** [src/language.ts](src/language.ts) parses `syntaxes/M68k-Assembly.tmLanguage.json` at runtime to learn instructions and their valid size extensions. Changing the TextMate grammar therefore changes parsing/completion behavior, not just highlighting. `ASMLine.init(language)` must be called before parsing.

**Parser.** [src/parser.ts](src/parser.ts) (`ASMLine`, `ASMDocument`) splits lines into label / instruction / data / comment with positions. It is the shared foundation for the formatter ([src/formatter.ts](src/formatter.ts), configured by [src/formatterConfiguration.ts](src/formatterConfiguration.ts)), hover, completion, and the symbol scanner ([src/symbols.ts](src/symbols.ts)).

**Workspace symbols.** [src/definitionHandler.ts](src/definitionHandler.ts) scans all source files (`SOURCE_FILES_GLOB`), kept up to date by a FileSystemWatcher, and serves definitions, references, document symbols, folding, and label/variable data for completion and hover.

**Documentation.** [src/documentation.ts](src/documentation.ts) loads markdown from `docs/` (`instructions/`, `hardware/`, `directives/`, `libs/`) to feed hover and completion. These docs ship with the extension and are also opened via the `showdoc` commands. `docs/` is a mirror of [m68k-instructions-documentation](https://github.com/prb28/m68k-instructions-documentation): edit the docs there first (it also holds the scripts that fetch them and regenerate `toc.md` from each file's first-line title), then copy them here with `python scripts/build/syncDocs.py` (expects the clone next to this repo, or pass `--source`). Do not edit `docs/` directly. The file name of a `hardware/` doc (`<ADDRESS>_<NAME>.md`) is what makes a register found by name or address, and its first line (`**title**`) is the hover title. The reference for their content is the Amiga Hardware Reference Manual register summary, not the amiga-dev wiki they were first taken from (it has shifted titles and typos).

**Register hover.** When a value is written to a register on the hovered line, [src/hover.ts](src/hover.ts) `markRegisterBits` marks its bits in the markdown tables of the register doc. It relies on the table layout of `docs/hardware`: a header cell ending with `Bit` (or `BIT#`) over cells holding a bit number (`15`) or a range (`14-13`), or a header `Bit | 15 | 14 | ...` with one column per bit. Keep that layout when writing a bits table.

**Build pipeline.** [src/customTaskProvider.ts](src/customTaskProvider.ts) contributes the `amigaassembly` task type, run in a Pseudoterminal. It chains [src/vasm.ts](src/vasm.ts) (assemble each file, parse errors into diagnostics), [src/vlink.ts](src/vlink.ts) (link), and [src/adf.ts](src/adf.ts) (build an ADF disk image). External tools run through [src/execHelper.ts](src/execHelper.ts). vasm, vlink and the adftools run by default in-process from `resources/wasm/<tool>_wasm.{js,wasm}`: when the `vasm` / `vlink` task configuration has no `command`, and when `adfgenerator` has no `ADFToolsParentDir` (`ExecutorHelper.runWasmTool` / `runWasmToolRetrieveOutput`, modules loaded with `createRequire`, never bundled by webpack). They are built by `Makefile.wasm` in `prb28/vasm-private` (private), `prb28/vlink-private` and `prb28/adftools`, and updated with `scripts/build/updateWasmTools.sh <vasm|vlink|adftools> <tag>`. A `command` / `ADFToolsParentDir` runs the executables as before. vbcc (`vc` config files) and the debugger (uae-dap source constants) still run the native `vasmm68k_mot` / `vlink`. The adftools write "Done." on stdout or stderr and exit with 1 even on success: `adf.ts` checks their output, not the exit code. Bundled binaries (vasm, vlink, vbcc, adftools, make, FS-UAE) are in `resources/bin/{win32,linux,darwin}`. The `amiga-assembly.binDir` setting defaults to `${extensionResourcesFolder}/bin/${platformName}`, and custom variables like this are expanded by [src/configVariables.ts](src/configVariables.ts). On non-Windows platforms, activation chmods those binaries to 755.

**Debugging.** The main debug type is `amiga-assembly`. `fs-uae`, `winuae`, and `uae-run` are deprecated legacy types that still work. [src/debugSession.ts](src/debugSession.ts) is a thin subclass of `uae-dap`'s `UAEDebugSession`. `prepareLaunchRequestArgs` maps the legacy launch schema (`options`, `emulator`, `type`) onto uae-dap args, and the adapter runs inline (`DebugAdapterInlineImplementation`). When `emulatorType: 'copperline'`, [src/copperlineDebug.ts](src/copperlineDebug.ts) instead flattens `copperlineOptions` and launches the external `copperline-ctl --dap` adapter. When `emulatorType: 'winuae6'` (official WinUAE 6.1+, path in `emulatorBin`), [src/winuae6Debug.ts](src/winuae6Debug.ts) runs the uae-dap adapter in its own process from `dist/uaeDapAdapter.js` (second webpack entry). To work on uae-dap with it, no link or rebuild of the extension is needed: run the "Server" launch configuration of the uae-dap repo (port 4711) and add `"debugServer": 4711` to the Amiga project's launch configuration. Webpack copies `node_modules/uae-dap/{wasm,bin}` into `dist/`. Launch-config schemas live in `package.json` under `contributes.debuggers`.

**Profiler.** [src/profiler/profileCommand.ts](src/profiler/profileCommand.ts) sends the custom request `amiga-assembly/profile` to [src/debugSession.ts](src/debugSession.ts) (bundled WinUAE / FS-UAE), or `copperline/profile` to Copperline (its `.cpuprofile` is opened by VS Code); the official WinUAE has no profiler. [src/profiler/capture.ts](src/profiler/capture.ts) runs `monitor profile` of the GDB server: it ignores without any reply a packet over 511 bytes, so the paths must be short. The file it writes ([src/profiler/profileFile.ts](src/profiler/profileFile.ts)) has DMA records of 58 bytes with WinUAE and 70 with FS-UAE, and a PC only for the first hunk and the ROM: [src/profiler/pcRecovery.ts](src/profiler/pcRecovery.ts) finds the others with the prefetch reads (cycle exact emulation only, so not with FS-UAE, where they are attributed to the routine called). The call stacks come from the trace of the instructions ([src/profiler/callStacks.ts](src/profiler/callStacks.ts)), not from unwind tables. The loops that only wait (blitter, or idle) are found by what they do ([src/profiler/waits.ts](src/profiler/waits.ts): nothing written, a hardware register read or no register changed), and shown as the routines `[Blitter wait]` and `[Idle]`. The first file of a profile has a `summary` of all its frames ([src/profiler/profileSummary.ts](src/profiler/profileSummary.ts)), compared with the one of another profile in the Compare tab: the lines are paired by routine and content, not by number. The webview ([src/profiler/viewer](src/profiler/viewer/README.md), preact, its own `tsconfig.json`, excluded from the main one and from eslint) is vendored from vscode-amiga-debug (GPL-3.0) and bundled in `dist/profilerViewer.js`; `preact` is pinned because its later types do not match it. Do not copy code from vscode-puae-debugger: it is GPL-2.0-only.

**File access.** Use [src/fsProxy.ts](src/fsProxy.ts) `FileProxy` (wraps `vscode.workspace.fs` with Uris) instead of Node `fs` directly.

**Webviews.** IFF image viewer ([src/iffImageViewer.ts](src/iffImageViewer.ts)) and BLTCON helper ([src/bltconHelper.ts](src/bltconHelper.ts)) load their front-end assets from `webviews/`.

**Other.** Calculator / expression evaluation ([src/calc.ts](src/calc.ts), [src/calcComponents.ts](src/calcComponents.ts), plain-JS `src/mathcalc.js`). Data-generator code lens ([src/expressionDataGenerator.ts](src/expressionDataGenerator.ts)). Disassembly views ([src/disassemble.ts](src/disassemble.ts), [src/disassemblyContentProvider.ts](src/disassemblyContentProvider.ts) for the `disassembly:` scheme and `.dbgasm` language). Example workspace creation ([src/workspaceManager.ts](src/workspaceManager.ts)).

## Tests

- Test fixtures (sample `.s` sources, expected-format outputs, IFF images, debug binaries) are in `test_files/`.
- [src/test/dummy.ts](src/test/dummy.ts) provides fake `TextDocument` / `WorkspaceConfiguration` / formatting options for unit-testing without real editors.

## Conventions

- Logging goes through `winston`, routed to the "Amiga Assembly" log output channel. Level comes from the `amiga-assembly.logLevel` setting.
- Settings are read through `ConfigurationHelper` (`retrieveStringPropertyInDefaultConf` etc.), not `vscode.workspace.getConfiguration` directly.
- Prettier config uses single quotes.
