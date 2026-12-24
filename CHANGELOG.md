# Changelog
All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](http://keepachangelog.com/en/1.0.0/)
and this project adheres to [Semantic Versioning](http://semver.org/spec/v2.0.0.html).

### [1.10.2] - pre-release
- Debugging of a program started from a floppy without AmigaDOS (trackloader), with the bundled WinUAE and FS-UAE, and WinUAE 6.1: `floppy` is the disk image to boot from, and `segments` the addresses where the program is loaded
  - Without its sources, only `floppy` is needed: the code is disassembled, from the boot block with `stopOnEntry`, from the address given in `entryPoint`, or where the program is when it is paused
- Debug: the disassembled files (`.dbgasm`) show the bytes of the instructions
- ADF generation: `rawFiles` writes files on the sectors of the disk, without file system, for the programs loaded by their boot block. `sourceRootDir` is not needed with it
- macOS: `vc` finds the includes and libraries of vbcc whatever the current directory (`file 'stdio.h' not found`)
- The example workspace can be started from a floppy without AmigaDOS: its boot block is in `trackloader`, with the task `trackloader: create ADF` and the launch configurations `WinUAE Trackloader Debug` and `FS-UAE Trackloader Debug`

### [1.10.1] - pre-release
- Profiler: during a debug session, the commands `Amiga Assembly: Profile a frame` and `Profile several frames...` (also in the debug toolbar) show where the time of a frame goes: flame graph of the routines, cost of each instruction, use of the bus, blits, copper list, registers and memory. The costs are also shown in the source files. It works with the bundled WinUAE and FS-UAE, and with Copperline (shown by the profile viewer of VS Code; 1.4.0 or later recommended, older versions can capture fewer frames than asked); the official WinUAE 6.1 has no profiler
  - The time spent to wait for the blitter, or for the next frame, is separated from the work: these loops are found in any program, without any setting, and the time left in the frame is shown
  - The `Compare` tab shows the differences with an older profile, for each routine and each line
  - The `Inside the Amiga` view, at the top of the profile, shows a line of the screen in slow motion to learn how the machine works: what the CPU, the blitter, the Copper and the DMA do at the same time, who has the bus, when one waits for another, and where the color of a pixel comes from. A map beside the picture shows which devices work in each line. The bitplanes are shown as they are in memory, with the word under the beam and the bits that make the number of the color, and so are the sprites. For the blitter, the sources and the destination are shown as pictures that fill while it works, with the operation between them; and for the pixel under the beam, the blit or the routine that has written it, also when it is in a previous frame of the capture (a program that prepares its picture one frame ahead). With FS-UAE, about 10 % of each line and the last lines are shown as not recorded: its profiler leaves them out
  - The registers written by the CPU are followed in the frame, as those written by the Copper: the colors and the `Custom Registers` were those of the start of the frame
  - The viewer comes from [vscode-amiga-debug](https://github.com/BartmanAbyss/vscode-amiga-debug) by Bartman/Abyss. The licenses of the bundled code are in `THIRD_PARTY_NOTICES.md`
- The bundled `vasmm68k_mot` compiled to WebAssembly is now the [version of Dr. Volker Barthelmann](http://www.compilers.de/vasm.html) (2.0g), with its license in `THIRD_PARTY_NOTICES.md`. It does not support the arguments of the `inline` directive (`inline elf`), nor `text` as a section type (`section name,text`: use `section name,code`)
- vbcc is compiled to WebAssembly too: `vc`, `vbccm68k`, `vasmm68k_mot` and `vlink` in `resources/bin` are now launchers of the WebAssembly tools, the same on every platform, in place of the executables. They run with the Node.js of VS Code in its terminals and tasks, and need `node` in the `PATH` elsewhere
  - vbcc is updated from 0.9h to 0.9i, and `vlink` in the terminals from 0.17 to 0.18b. On Windows `vc` no longer writes its temporary files in the root of the disk
  - On Windows the launchers are `.cmd` files: replace `vc.exe` by `vc` in your makefiles (`vc.cmd` with a Unix shell like Git Bash)
  - The tasks with `"command": "${config:amiga-assembly.binDir}/vasmm68k_mot"` or `vlink` still work: they use the WebAssembly tools
  - The licenses of `vlink` and `vbcc` are in `THIRD_PARTY_NOTICES.md`
- Choice of the Amiga to emulate, with the same setting for all the emulators (bundled WinUAE and FS-UAE, WinUAE 6.1, Copperline): `"machine": { "model": "A1200" }` in the launch configuration ([Discussion #236](https://github.com/prb28/vscode-amiga-assembly/discussions/236))
  - Models: Amiga 500, 500+, 600, 1200, 3000, 4000 and CD32, each with its standard configuration. Optional changes, as expansions would make them: `cpu` (68000 to 68060), `fpu`, `chipset` (an Amiga 500 with ECS), `chipRam`, `slowRam`, `fastRam`, `video` (`PAL` or `NTSC`) and `kickstart` (path of a ROM: by default, the free AROS ROM)
  - The command `Amiga Assembly: Configure the Amiga machine` opens a view to choose it with pictures of the computers and check boxes for the expansions, the ROM and the CPU of the build: it writes the machine in `launch.json`, and `-m680x0` / `-m68882` in the vasm options of `tasks.json`. The launch configurations to change are chosen with check boxes, and the view shows those whose emulator options choose another machine
  - The options in `emulatorArgs` and `copperlineOptions` have priority, so the existing configurations are not changed. When they choose a model or a configuration file, `machine` is not used
  - The profiler of the bundled emulators needs a 68030 or older CPU: with a 68040 or 68060, a message explains it
  - The bundled WinUAE needs a Kickstart 3.1 ROM for the CD32: it does not start it with AROS. The Amiga 1000 is not available: Copperline and FS-UAE need its boot ROM and a Kickstart disk
  - The launch configurations of the example workspace have this setting: with the bundled WinUAE, they were run with the more recent ECS Agnus
- The example workspace starts with a menu of examples, to see how the Amiga works one part at a time: the Copper, the bitplanes, the sprites, the blitter, the CPU and the blitter in parallel, the audio DMA, then a complete demo. Each one has its own short source file (`example_*.s`), with comments that say what to look at in the `Inside the Amiga` view. Existing projects are not changed

### [1.9.2] - pre-release
- The build uses `vasmm68k_mot`, `vlink` and the adftools compiled to WebAssembly by default: they run inside VS Code, without starting a process. Set `command` in the `vasm` / `vlink` configuration of the `amigaassembly` task, or `ADFToolsParentDir` in its `adfgenerator` configuration, to use executables, as before (existing tasks that set them keep the executables)
- Debugging with the official [WinUAE](https://www.winuae.net/) 6.1 or later on Windows, Linux x64 and macOS Apple Silicon: `emulatorType: "winuae6"`, with the path of WinUAE in `emulatorBin`. The copper thread is only available with the bundled emulators


### [1.9.1] - 2026-11-22
- [Pull #387](https://github.com/prb28/vscode-amiga-assembly/pull/387) Copperline: memory formats and the DISASSEMBLED MEMORY view - (from LinuxJedi)
- [Issue] Fix labels résolutions when hovering in edit view
- [Issue] Documentation updated

### [1.9.0] - 2026-10-24
- [Issue #377](https://github.com/prb28/vscode-amiga-assembly/issues/377) vasm / vlink are run without a shell: the build no longer fails when a path (user directory, workspace, `binDir`) contains spaces or characters like `&`, `%`, `'`, `(`, `$`
- [Issue #208](https://github.com/prb28/vscode-amiga-assembly/issues/208) Hardware registers documentation
  - Hover on a register written with a value (`move.w #$8000,BLTCON1(a5)`): the bits set are marked in the bits table of the register documentation (`15 ●`), the value of a bits range is shown (`14-13 = %10`), and a `Value` row is added to the tables with one column per bit (`COLORxx`, `BLTSIZE`, `DIWSTRT`...)
  - `BLTCON1` and `BLTCON0L` had the title of another register. `BLTCON0` / `BLTCON1` are checked against the Amiga Hardware Reference Manual: area and line modes have their own table, line mode bits are `START3-0` / `TEXTURE3-0`, bits 7 and 5 of `BLTCON1` are `0` in line mode. `BLTCON0L` only documents its 8 minterm bits
  - `SERDATR`, CIAB `PRB` and `HSSTRT` had the title of another register, `BPLHDAT` had the description of `BPLHMOD`
  - `DSKDAT` (was `DKSDAT`) and `BPLHSTRT` (was `BLTHSTRT`) were misspelled: their documentation was not found. A duplicate of `INTENA` named `POTINP` at `$dff09a` is removed
- [Issue #356](https://github.com/prb28/vscode-amiga-assembly/issues/356) No more folding icon on the structure offsets and the constants (`rs`, `so`, `fo`, `equ`, `set`, `equr`, `reg`, `=`): they were folded like a label of code
- [Issue #353](https://github.com/prb28/vscode-amiga-assembly/issues/353) Compile on save no longer opens the tasks picker, compiles the saved document (not the document of the active editor), and shows its failure in an error message
- [Issue #354](https://github.com/prb28/vscode-amiga-assembly/issues/354) Constants defined with colons (`NAME:: = 2`, `NAME: equ 2`) are recognized as constants (hover, completion, outline, formatting)
- [Issue #328](https://github.com/prb28/vscode-amiga-assembly/issues/328) ADF generation with a custom boot block source (`bootBlockSourceFile`) failed: the `.bb` file was not created. The compile errors of the boot block source are now reported
- [Issue #376](https://github.com/prb28/vscode-amiga-assembly/issues/376) A symbol defined in several files resolves to the definition visible from the current file
- [Issue #369](https://github.com/prb28/vscode-amiga-assembly/issues/369) Local labels starting with `@` (`@loop`) are scoped to their parent label (outline, definitions, references, hover, completion). vasm does not support them (`label <@loop> redefined`): a quick fix converts them to `.` local labels
- [Issue #358](https://github.com/prb28/vscode-amiga-assembly/issues/358) `rseven` directive is documented (completion and hover). The `ds` documentation said that the reserved space was undefined: it is filled with zeros (`dcb.x <exp>,0`)
- [Issue #344](https://github.com/prb28/vscode-amiga-assembly/issues/344) Labels ending with `::` no longer keep a colon in their name (completion, outline, breadcrumbs)
- [Issue #365](https://github.com/prb28/vscode-amiga-assembly/issues/365) The check on save uses the vasm configuration of the workspace tasks (`tasks.json`) instead of the default arguments: options like `-spaces` were ignored and `move.w joy1dat + custom,d1` was reported as an error 9

### [1.8.16] - pre-release
- Syntax coloring: the TextMate grammar is rewritten around the line layout (label / mnemonic / operands / comment)
  - [Issue #343](https://github.com/prb28/vscode-amiga-assembly/issues/343) `macro`, `ds`, `dc`, `rs.x` directives are colored as directives
  - [Issue #346](https://github.com/prb28/vscode-amiga-assembly/issues/346) Immediate `#` and expression operators have their own colors
  - [Issue #347](https://github.com/prb28/vscode-amiga-assembly/issues/347) Operands named like instructions (`bsr Move`) are no longer colored as instructions
  - [Issue #348](https://github.com/prb28/vscode-amiga-assembly/issues/348) `sr`, `ccr`, `usp` and control registers, `__RS`, `__SO`, `__FO`, `NARG` are colored
  - [Issue #349](https://github.com/prb28/vscode-amiga-assembly/issues/349) Digits inside a symbol (`color00`) are no longer colored as numbers
  - [Issue #350](https://github.com/prb28/vscode-amiga-assembly/issues/350) Macro invocations are colored like macro definitions
  - [Issue #352](https://github.com/prb28/vscode-amiga-assembly/issues/352) `*` in an expression is the program counter, not a comment
  - [Issue #355](https://github.com/prb28/vscode-amiga-assembly/issues/355) `if` directive is colored
  - [Issue #363](https://github.com/prb28/vscode-amiga-assembly/issues/363) `rseven` directive is colored
  - Size suffixes (`move.l`, `dc.w`, `$dff180.w`) have their own color (`support.type.size.m68k`)
  - Renamed scopes (for `editor.tokenColorCustomizations` users): `keyword.other.opcode.mem.m68k` → `keyword.control.directive.data.m68k`, `keyword.other.opcode.pc.m68k` → `keyword.control.directive.data.pc.m68k`, `keyword.operator.assignment.stack.*.m68k` → `keyword.control.directive.storage.m68k`, `meta.label.global.m68k` → `entity.name.label.m68k`, `variable.other.macro.m68k` → `entity.name.function.macro.m68k`
- Formatter
  - [Issue #267](https://github.com/prb28/vscode-amiga-assembly/issues/267) New option `amiga-assembly.format.spaceAfterComma` to put a space after the commas separating the operands (needs the vasm `-spaces` option)
  - A `;` inside a single quoted string is no longer taken as a comment start (the string was modified by the formatter)
  - Indented labels ending with `:` (`    label:  nop`) and labels glued to the instruction (`label:move.l d0,d1`) are correctly parsed
- Build
  - [Issue #377](https://github.com/prb28/vscode-amiga-assembly/issues/377) A tool path containing spaces (vasm / vlink in a `binDir` with spaces) is now quoted, it made the build fail on Windows
  - The build now fails with the tool error message when vasm / vlink cannot be run (e.g. an invalid `binDir`), instead of ending with `Build Success`

### [1.8.15] - pre-release
- [Issue #372](https://github.com/prb28/vscode-amiga-assembly/issues/372) Add Copperline as a launch and attach debug target
- [Issue #325](https://github.com/prb28/vscode-amiga-assembly/issues/325) When entrypoint is not found an error should be sent

### [1.8.14] - pre-release
- [Issue #147](https://github.com/prb28/vscode-amiga-assembly/issues/147) Label folding including local labels

### [1.8.13] - stable-release - 2025-02-17
- [Issue #319](https://github.com/prb28/vscode-amiga-assembly/pull/319) Build task fails with spaces in filename

### [1.8.12] - stable-release - 2024-12-23
- [Issue #313](https://github.com/prb28/vscode-amiga-assembly/pull/313) *mojzesh* vasm console output skewed on macos

### [1.8.11] - pre-release
- [Issue #308](https://github.com/prb28/vscode-amiga-assembly/issues/308) *neildavis* No documentation for DCB directive 

### [1.8.10] - stable-release - 2023-07-01

### [1.8.9] - pre-release
- [Issue #304](https://github.com/prb28/vscode-amiga-assembly/issues/304) strange behavior when debugging
- [Issue #286](https://github.com/prb28/vscode-amiga-assembly/issues/286) vasm output suppressed during build since 1.8.4

### [1.8.7] - pre-release
- [Issue #291](https://github.com/prb28/vscode-amiga-assembly/issues/291) Compatibility issue with vscode 1.86.0

### [1.8.6] - 2023-11-18
- [Issue #263](https://github.com/prb28/vscode-amiga-assembly/issues/263) Traps are not processed properly / regression stop on start

### [1.8.5] - 2023-11-15
- [Issue #263](https://github.com/prb28/vscode-amiga-assembly/issues/263) Traps are not processed properly

### [1.8.4] - 2023-11-14
- [Issue #274](https://github.com/prb28/vscode-amiga-assembly/issues/274) Error message in disassembly view

### [1.8.3] - 2023-03-24
- [Issue #262](https://github.com/prb28/vscode-amiga-assembly/issues/262) Link order cannot be set (Bug partly still present)

### [1.8.2] - 2023-03-23
- [Issue #260](https://github.com/prb28/vscode-amiga-assembly/issues/260) Breakpoint not hit and stepping in function not correct
- [Issue #259](https://github.com/prb28/vscode-amiga-assembly/issues/259) Link order cannot be set

### [1.8.1] - 2023-03-16
- [Issue #257](https://github.com/prb28/vscode-amiga-assembly/issues/257) Binaries not marked as executable on macOS

### [1.8.0] - 2023-03-13
- [Feat #253](https://github.com/prb28/vscode-amiga-assembly/issues/253) *grahambates* New FS-UAE fork
- [Feat #252](https://github.com/prb28/vscode-amiga-assembly/issues/252) Include binaries and example project in the extension
- [Issue #233](https://github.com/prb28/vscode-amiga-assembly/issues/233) Build warnings stop the build
- [Feat #229](https://github.com/prb28/vscode-amiga-assembly/pull/229) *grahambates* BLTCON Helper

### [1.6.0] - 2022-07-06
- [Feat #221](https://github.com/prb28/vscode-amiga-assembly/pull/221) *grahambates* Use of external debugger
    - Conditional breakpoints
    - Log points
    - Custom registers in variables list, including named sub-fields for specific bit ranges
    - Additional formats for variables, including signed and size variants
    - Label offset annotations for address registers

### [1.4.0] - 2022-05-08
- [Feat #215](https://github.com/prb28/vscode-amiga-assembly/pull/215) *grahambates* Substitute variables in config args
- [Feat #213](https://github.com/prb28/vscode-amiga-assembly/issues/213) multi-root workspace integration
- [Issue #211](https://github.com/prb28/vscode-amiga-assembly/issues/211) Unable to Download Binaries
- [Feat #210](https://github.com/prb28/vscode-amiga-assembly/issues/210) Use of the default disassembly view of vscode
- [Issue #205](https://github.com/prb28/vscode-amiga-assembly/issues/205) Debugger not activating
- [Feat #201](https://github.com/prb28/vscode-amiga-assembly/issues/201) Add vscode hex editor for memory editing
### [1.2.0] - 2022-02-06
- Stable release from 1.1.x versions
### [1.1.x] - 2022-02-03
- [Fix #200](https://github.com/prb28/vscode-amiga-assembly/issues/200) Undefined symbols not reported in errors view
- [Fix #197](https://github.com/prb28/vscode-amiga-assembly/issues/197) File resolution of the build errors wrong
- Fix preventing program name for example workspace with ".s"
- Updated documentation
- [Feat #192](https://github.com/prb28/vscode-amiga-assembly/pull/192) *grahambates* Improve outline by setting label ranges
- [Feat #191](https://github.com/prb28/vscode-amiga-assembly/pull/191) *grahambates* Add xref symbols for completion/hover
- [Fix #190](https://github.com/prb28/vscode-amiga-assembly/pull/190) *grahambates* Don't complete prefixed local labels
- [Feat #189](https://github.com/prb28/vscode-amiga-assembly/pull/189) *grahambates* Extract docs from comments
- [Fix #188](https://github.com/prb28/vscode-amiga-assembly/pull/188) amigaassembly: compile current file does not honor vasm settings
- [Feat #187](https://github.com/prb28/vscode-amiga-assembly/pull/187) *grahambates* Improve include path completions
- [Feat #186](https://github.com/prb28/vscode-amiga-assembly/pull/186) *grahambates* Handle local labels correctly
- [Feat #185](https://github.com/prb28/vscode-amiga-assembly/pull/185) *grahambates* Macro and CPU register completions 
- [Feat #184](https://github.com/prb28/vscode-amiga-assembly/pull/184) *grahambates* Completion improvements
- [Feat #183](https://github.com/prb28/vscode-amiga-assembly/pull/183) *grahambates* Preserve case of completions
- [Feat #182](https://github.com/prb28/vscode-amiga-assembly/pull/182) *grahambates* Add documentation for compiler directives
- [Feat #181](https://github.com/prb28/vscode-amiga-assembly/pull/181) *grahambates* Provide completion for labels
- [Issue #179](https://github.com/prb28/vscode-amiga-assembly/issues/179) *grahambates* Labels containing opcodes / control words are formatted incorrect
- [Issue #178](https://github.com/prb28/vscode-amiga-assembly/issues/178) Create ADF with defined Bootblock not work
- [Feat #176](https://github.com/prb28/vscode-amiga-assembly/issues/176) Compress the extension with webpack
- [Pull #173](https://github.com/prb28/vscode-amiga-assembly/pull/173) *dansalvato* Data Generator minor fixes
- [Feat #165](https://github.com/prb28/vscode-amiga-assembly/issues/165) Memory read/write/readwrite watch breakpoint on WinUAE

### [1.0.0] - 2021-11-27
- Configuration *checkErrorOnSave* to disable compile on save to check errors
- [Pull #171](https://github.com/prb28/vscode-amiga-assembly/pull/171) *dansalvato* Fix color picker float <-> hex calculations
- [Feat #170](https://github.com/prb28/vscode-amiga-assembly/issues/170) Add a "Run current file" launch configuration
- [Feat #164](https://github.com/prb28/vscode-amiga-assembly/issues/164) Able to change the filename from GENCOP
- [Feat #153](https://github.com/prb28/vscode-amiga-assembly/issues/153) Add command to download the example project workspace
- [Feat #152](https://github.com/prb28/vscode-amiga-assembly/issues/152) Automatically download binaries
- [Issue #150](https://github.com/prb28/vscode-amiga-assembly/issues/150) Copper disassemble does not work with winuae 
- [Feat #149](https://github.com/prb28/vscode-amiga-assembly/issues/149) Select variable view format during debug
- [Issue #143](https://github.com/prb28/vscode-amiga-assembly/issues/143) spawn vasmm68k_mot ENOENT
- [Issue #142](https://github.com/prb28/vscode-amiga-assembly/issues/142) Consider register aliases in "List used registers in selection"
- [Issue #141](https://github.com/prb28/vscode-amiga-assembly/issues/141) If there are any compile/linker errors stop the emulation from running
- [Feat #140](https://github.com/prb28/vscode-amiga-assembly/issues/140) Right click to add a memory dump in the watch window
- [Issue #139](https://github.com/prb28/vscode-amiga-assembly/issues/139) Memory dump documentation is wrong
- [Feat #128](https://github.com/prb28/vscode-amiga-assembly/issues/128) Include files reference/autocomplete
- [Feat #109](https://github.com/prb28/vscode-amiga-assembly/issues/109) Provide standard vscode tasks 
### [0.21.3] - 2021-05-13
- [Issue #157](https://github.com/prb28/vscode-amiga-assembly/issues/157) Version 0.21.2 : breakpoints in the beginning of the program not hit

### [0.21.2] - 2021-05-11
- [Issue #156](https://github.com/prb28/vscode-amiga-assembly/issues/156) Incompatibility with vscode 1.56

### [0.21.1] - 2021-01-10
- [Issue #135](https://github.com/prb28/vscode-amiga-assembly/issues/135) Regressions with 0.21 (default exceptions mask fix)

### [0.21] - 2021-01-04
- [Issue #130](https://github.com/prb28/vscode-amiga-assembly/issues/130) Builtin ADFGenerator failures
- [Feat #122](https://github.com/prb28/vscode-amiga-assembly/issues/122) Feature: Show CCR (Conditional Code Register) at debugging
- [Feat #114](https://github.com/prb28/vscode-amiga-assembly/issues/114) WinUAE GDB Support

### [0.20] - 2020-07-27
- [Issue #117](https://github.com/prb28/vscode-amiga-assembly/issues/117) _ in variable
- [Issue #116](https://github.com/prb28/vscode-amiga-assembly/issues/116) Support blitter wait in copperDisassembler
- [Issue #112](https://github.com/prb28/vscode-amiga-assembly/issues/112) Current directory wrong when debugging
- [Feat #75](https://github.com/prb28/vscode-amiga-assembly/issues/75) Better documentation with examples for ASM instructions

### [0.19.1] - 2020-01-05
- [Issue #111](https://github.com/prb28/vscode-amiga-assembly/issues/111) Setting an absolute path in amiga-assembly.tmpDir outside the workspace does not work
- [Issue #110](https://github.com/prb28/vscode-amiga-assembly/issues/110) Bug in Add Bitwise operators to calculations

### [0.19.0] - 2019-12-30
- [Feat #107](https://github.com/prb28/vscode-amiga-assembly/issues/107) Don't use hardcoded build as temp path when saving
- [Feat #106](https://github.com/prb28/vscode-amiga-assembly/issues/105) Add "step out" in debug capabilities
- [Issue #105](https://github.com/prb28/vscode-amiga-assembly/issues/105) Debugger hangs when getting back (rts) from a jsr call) 
- [Issue #102](https://github.com/prb28/vscode-amiga-assembly/issues/102) Multiple code SECTIONs cause debug output to be off
- [Feat #101](https://github.com/prb28/vscode-amiga-assembly/issues/101) Do not show the "please configure VASM" message if it is disabled in the settings
- [Feat #100](https://github.com/prb28/vscode-amiga-assembly/issues/100) Add register addresses to hover data
- [Feat #95](https://github.com/prb28/vscode-amiga-assembly/issues/95) Generate Boot Block Code
- [Feat #85](https://github.com/prb28/vscode-amiga-assembly/issues/85) Use vscode.workspace.fs instead of fs in the extension
- [Feat #79](https://github.com/prb28/vscode-amiga-assembly/issues/79) Modify market data with expression or defaults

### [0.18.2] - 2019-10-27
- [Issue #99](https://github.com/prb28/vscode-amiga-assembly/issues/99) List used registers sometimes incorrect
- [Issue #98](https://github.com/prb28/vscode-amiga-assembly/issues/98) A line containing a macro and mnemonic is badly formatted

### [0.18.1] - 2019-10-21
- [Issue #97](https://github.com/prb28/vscode-amiga-assembly/issues/97) Code builded outside the application can't be debugged 
- [Feat #87](https://github.com/prb28/vscode-amiga-assembly/issues/87) Use of Webview.toWebviewResource

### [0.18.0] - 2019-09-21
- [Feat #91](https://github.com/prb28/vscode-amiga-assembly/issues/91) Add ascii representation in popups
- [Feat #89](https://github.com/prb28/vscode-amiga-assembly/issues/89) Gdb remote protocol review
- [Feat #88](https://github.com/prb28/vscode-amiga-assembly/issues/88) Check for GUI settings edit
- [Feat #86](https://github.com/prb28/vscode-amiga-assembly/issues/86) Migrate vscode testing api to vscode-test
- [Issue #83](https://github.com/prb28/vscode-amiga-assembly/issues/83) "Format Document" indent character ; in dc.b "strings"
- [Issue #80](https://github.com/prb28/vscode-amiga-assembly/issues/80) Source file names always upper case on windows when debugging
- [Feat #78](https://github.com/prb28/vscode-amiga-assembly/issues/78) Implement supportsReadMemoryRequest and supportsDisassembleRequest
- [Feat #73](https://github.com/prb28/vscode-amiga-assembly/issues/73) Format ASM files with tabs
- [Feat #72](https://github.com/prb28/vscode-amiga-assembly/issues/72) Enhance formatting for generated data #72

### [0.17.0] - 2019-05-15
- [Issue #74](https://github.com/prb28/vscode-amiga-assembly/issues/74) Contextual documentation: not all mnemonics are recognized
- [Issue #68](https://github.com/prb28/vscode-amiga-assembly/issues/68) Presentation of the value set to a register $102 (BPLCON1) is wrong
- [Feat #66](https://github.com/prb28/vscode-amiga-assembly/issues/66) Debug C source files
- [Feat #63](https://github.com/prb28/vscode-amiga-assembly/issues/63) IntelliSense for commodore libraries
- Documentation table of contents
- Set the entry point for vlink linker
- Completion for variable and library functions in assembly

### [0.16.0] - 2019-04-21
- [Feat #40](https://github.com/prb28/vscode-amiga-assembly/issues/40) View iff/ilbm images

### [0.15.0] - 2019-04-18
- [Feat #58](https://github.com/prb28/vscode-amiga-assembly/issues/58) Name of generated ADF
- [Feat #57](https://github.com/prb28/vscode-amiga-assembly/issues/57) Feature: Sinus data generator

### [0.14.0] - 2019-04-07
- [Issue #59](https://github.com/prb28/vscode-amiga-assembly/issues/59) Missing vasm Link Error
- [Issue #56](https://github.com/prb28/vscode-amiga-assembly/issues/56) Wrong tool tip formatting of values
- [Feat #55](https://github.com/prb28/vscode-amiga-assembly/issues/55) Copper debugging

### [0.13.0] - 2019-02-09
- [Feat #54](https://github.com/prb28/vscode-amiga-assembly/issues/54) Hierarchical Outline
- [Feat #48](https://github.com/prb28/vscode-amiga-assembly/issues/48) Display used/free registers in selected codeblock

### [0.12.0] - 2019-01-15
- [Feat #46](https://github.com/prb28/vscode-amiga-assembly/issues/46) Evaluate variables values
- [Feat #45](https://github.com/prb28/vscode-amiga-assembly/issues/45) Set a preferred comment and/or instruction position while formatting a source
- [Feat #44](https://github.com/prb28/vscode-amiga-assembly/issues/44) Provide outline information

### [0.11.0] - 2019-01-02
- [Feat #37](https://github.com/prb28/vscode-amiga-assembly/issues/39) Generate adf file with the output
- [Issue #43](https://github.com/prb28/vscode-amiga-assembly/issues/43) Bad assignment formatting
- [Issue #41](https://github.com/prb28/vscode-amiga-assembly/issues/41) When running the program, the stop button should kill FS-UAE

### [0.10.2] - 2018-12-23
- [Feat #37](https://github.com/prb28/vscode-amiga-assembly/issues/37) Text format should align = or equ statements
- [Issue #38](https://github.com/prb28/vscode-amiga-assembly/issues/38) Breakpoint set before debugging session start is not sent to fs-uae 

### [0.10.1] - 2018-11-13
- Formatter fixes (macros)
- Vasm error parsing fixes

### [0.10.0] - 2018-10-28
- [Feat #32](https://github.com/prb28/vscode-amiga-assembly/issues/32) Print memory addresses in custom registries (dffxxx)
- [Issue #31](https://github.com/prb28/vscode-amiga-assembly/issues/31) Bad symbol address if it is in a different segment/sections from code
- [Issue #30](https://github.com/prb28/vscode-amiga-assembly/issues/30) Bad addresses in memory dump
- [Issue #28](https://github.com/prb28/vscode-amiga-assembly/issues/28) Working directory for emulator is invalid
- [Feat #26](https://github.com/prb28/vscode-amiga-assembly/issues/26) Copper disassembly 
- [Issue #25](https://github.com/prb28/vscode-amiga-assembly/issues/25) command 'amiga-assembly.disassemble-file' not found after update

### [0.9.0] - 2018-10-14
- [Feat #21](https://github.com/prb28/vscode-amiga-assembly/issues/21) Show disassembled code in editor for stack trace selection without source, breakpoints on disassembled code
- [Issue #24](https://github.com/prb28/vscode-amiga-assembly/issues/24) Better error messages on bad settings and launch parameters

### [0.8.0] - 2018-09-20
- [Issue #23](https://github.com/prb28/vscode-amiga-assembly/issues/23) Add a reference provider
- [Issue #22](https://github.com/prb28/vscode-amiga-assembly/issues/22) Add a definition provider
- [Issue #19](https://github.com/prb28/vscode-amiga-assembly/issues/19) * may represents the current pc in a operand symbol
- [Feat #18](https://github.com/prb28/vscode-amiga-assembly/issues/18) Accept octal numbers 
- [Feat #16](https://github.com/prb28/vscode-amiga-assembly/issues/16) Add VASM directives to documentation

### [0.7.0] - 2018-09-03
- Run and Debug with FS-UAE
- Disassemble a file

### [0.6.2] - 2018-06-28
- [Issue #3](https://github.com/prb28/vscode-amiga-assembly/issues/3) Language Packs category is for display language extensions

### [0.6.0] - 2018-06-01
- Integration of VASM : build and diagnostics in the editor
- Integration of VLINK : linking the executable
- m68k instruction set documentation (contribution from [Stephen Moody](https://github.com/SteveMoody73))
- [Issue #1](https://github.com/prb28/vscode-amiga-assembly/issues/1) Parsing error in calculator

### [0.5.0] - 2018-05-20
- Color provider
- Added documentation for CIAA and CIAB
- Shows the values set to the registers
- Show values in decimal / hexadecimal and binary
- Calculator

### [0.4.0] - 2018-05-15
- Format selection of document
- Format on typing
- Configurable default spacings

### [0.3.0] - 2018-05-14
- Documentation hover keywords (instructions and register)

### [0.2.0] - 2018-05-11
- Initial release of Amiga Assembly
- Editor Highlights
- Document Formatting
