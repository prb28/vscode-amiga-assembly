# Profile viewer

Webview of the `.amigaprofile` files, bundled by webpack in `dist/profilerViewer.js`.

It comes from [vscode-amiga-debug](https://github.com/BartmanAbyss/vscode-amiga-debug) (Bartman/Abyss, GPL-3.0),
commit `055097bba74dd1b2f764dcb90781d2017bd1d499`, directory `src/client`. Parts of it are from
[vscode-js-profile-visualizer](https://github.com/microsoft/vscode-js-profile-visualizer) (Microsoft, MIT).

Changes:
- the ELF disassembly, save state and shrinkler views are removed
- `client/disassembly.ts`: the code is disassembled here, from the memory, and not by objdump
- the addresses are absolute, and a program can have several code hunks
- the waits are separated from the work (summary, flame graph), and `client/compare.tsx` shows the differences with
  another profile: they are computed by the extension (`../waits.ts`, `../profileSummary.ts`)
- Resources: the sprites are found with their DMA (`client/sprites.ts`); Screen: the frozen frame explains what it shows
- the costs of the current frame are sent to the extension, that shows them in the source files
