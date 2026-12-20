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
- `client/inside`: the `Inside the Amiga` view, to learn how the devices work in parallel and share the bus. Its Copper
  instructions come from the words read on the bus, not from the list in memory, that a program can change in the frame
  (`GetCopper` in `client/dma.ts`, used by the Copper tab and Resources as well).
  The bitplanes, the sprites and the blits in memory (`bitplanes.tsx`, `sprites.tsx`, `blits.tsx`) come from the bus as well
- `client/dma.ts`: the custom registers written by the CPU are followed as well (`getCpuCustomWrite`)
- `client/screen.ts`: the colors change at the same pixel as on the screenshots of WinUAE; the colors written by the CPU, or before the frame, are drawn (so are the other registers written by the CPU); the background color is
  drawn around the window and without bitplanes
- the lines and slots of all the tabs are the position of the beam (`BEAM_OFFSET`), and the Blitter tab shows the same blocks
  of memory as `client/inside`
- `DmaRecord.missing`: cycles that FS-UAE does not write in its file
- the costs of the current frame are sent to the extension, that shows them in the source files
