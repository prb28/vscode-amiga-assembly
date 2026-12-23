# Amiga Assembly for Visual Studio Code
Amiga Assembly for Visual Studio Code is a extension to support assembly language for the Amiga Motorola 68000 machines and emulators.

Visit the [WIKI](https://github.com/prb28/vscode-amiga-assembly/wiki) pages to discover all the features and get the documentation.

**For an easy startup try the** [getting started example](https://github.com/prb28/vscode-amiga-assembly/wiki/Getting-started).

### Run and Debug with FS-UAE, WinUAE or Copperline
![Debug](images/debug.gif)

[Debugging with Copperline](https://github.com/prb28/vscode-amiga-assembly/wiki/Copperline) is available by selecting
`emulatorType: "copperline"` in an Amiga Assembly launch or attach configuration.

The official [WinUAE](https://www.winuae.net/) 6.1 or later (Windows, Linux x64, macOS Apple Silicon) is available by selecting
`emulatorType: "winuae6"` and setting the path of WinUAE in `emulatorBin`. The bundled WinUAE (`emulatorType: "winuae"`, Windows only)
is still available. On Linux, the WinUAE AppImage needs glibc 2.38 or later (Ubuntu 24.04) and the `libopengl0` package.

### Breaking changes
- see [Breaking changes](https://github.com/prb28/vscode-amiga-assembly/wiki/Breaking-Changes) for more details
- 1.9: some syntax coloring scopes are renamed, update your `editor.tokenColorCustomizations` (see [Breaking changes](https://github.com/prb28/vscode-amiga-assembly/wiki/Breaking-Changes#19))

## New in 1.10
- Profiler: `Amiga Assembly: Profile a frame` shows, during a debug session, where the time of a frame goes: flame graph, cost of each instruction (also in the source files), bus usage, blits, copper list, registers and memory. Two profiles can be compared. Available with the bundled WinUAE and FS-UAE, and with Copperline (in the VS Code profile viewer)
- `Inside the Amiga` view in the profiles of WinUAE and FS-UAE: a line of the screen in slow motion, to see what the CPU, the blitter, the Copper and the DMA do at the same time, and where the color of a pixel comes from
- Choice of the Amiga to emulate (A500, A500+, A600, A1200, A3000, A4000, CD32, with their expansions) with the same `machine` setting for all the emulators, and a view to choose it: `Amiga Assembly: Configure the Amiga machine`
- Example workspace with a menu of commented examples: Copper, bitplanes, sprites, blitter, CPU and blitter in parallel, audio, and a complete demo
- Debugging with the official [WinUAE](https://www.winuae.net/) 6.1 or later on Windows, Linux and macOS (no profiler)
- vasm, vlink and the adftools run inside VS Code, compiled to WebAssembly, as well as vbcc in the terminals
- More details in the [changelog](CHANGELOG.md)

### Other features
### Run and Debug
- Run a program in [FS-UAE](https://fs-uae.net/), [WinUAE](https://www.winuae.net/) or [Copperline](https://github.com/CopperlineHQ/Copperline)
- Disassemble a file with capstone
- Show disassembled code in editor for stack trace selection without source, breakpoints on disassembled code

## Features
### VASM and VLINK integration
You can compile your program with [VASM](http://www.compilers.de/vasm.html) and [VLINK](http://sun.hasenbraten.de/vlink/).

By default the build uses `vasmm68k_mot`, `vlink` and the adftools (ADF disk generation) compiled to WebAssembly, bundled with the extension: they run inside VS Code, the same way on every platform. To use executables instead, set their path in the configuration of your `amigaassembly` task: `command` for `vasm` and `vlink`, `ADFToolsParentDir` (directory of `adfcreate`, `adfcopy`, `adfinst`, `adfmakedir`) for `adfgenerator`. For example:

```json
"vasm": {
    "enabled": true,
    "command": "/path/to/vasmm68k_mot",
    "args": ["-m68000", "-Fhunk", "-linedebug"]
},
"vlink": {
    "enabled": true,
    "command": "/path/to/vlink",
    ...
},
"adfgenerator": {
    "ADFToolsParentDir": "${config:amiga-assembly.binDir}",
    ...
}
```

![Output window screenshot](images/buildworkspace.gif)

### VBCC
The C compiler [vbcc](http://www.compilers.de/vbcc.html) is bundled too, with its configurations (`kick13`, `aos68k`...) and libraries. Run `vc` from the directory of the `amiga-assembly.binDir` setting, in a terminal, a makefile or a `shell` task:

```json
{
    "label": "compile C",
    "type": "shell",
    "command": "${config:amiga-assembly.binDir}/vc",
    "args": ["+kick13", "-o", "uae/dh0/myprogram", "main.c"]
}
```

`vc`, `vbccm68k`, `vasmm68k_mot` and `vlink` are launchers of the tools compiled to WebAssembly. They need no installation in VS Code, and `node` in the `PATH` outside of it. `VBCC` is set to their directory if it is not defined.

### Motorola 68K Assembly Language Support
This feature is based on the work of Steve Saunders for Sublime Text m68k extension, it's available at https://github.com/stevenjs/M68k-Assembly. Some keywords have been added to be more accurate with the Amiga assembly.

### Inline documentation
Contains a set of markdown documentations for m68k instructions and basic libraries of the Amiga.

### Document Formatting
#### Format a document
The assembly language will be formatted with the standard shortcuts :
- On Windows Shift + Alt + F
- On Mac Shift + Option + F
- On Ubuntu Ctrl + Shift + I
- or Ctrl + Shift + P (or Command + Shift + P on Mac), and then search for "Format Document".

![Formatting screenshot](images/formatting.gif)

#### Format a selection
- The format sizes are calculated only for the selection 

![Formatting screenshot](images/formattingrange.gif)

### Contextual documentation 
- On passing over an assembly command a short documentation will appear.
- On passing over a register address or name a short documentation will appear.

![Tooltip for instruction screenshot](images/hover.gif)

### Presentation of the value set to a register

![Presentation of a register value](images/hoverregisterv.gif)

### Shows a number in decimal / hexadecimal and binary

![Presentation of a value](images/hovervalue.gif)

### Calculator
- Simple calculator command

![Simple calculator command](images/calculator.gif)

### Color editor
- Visualization of the color set to a register and visual edition

![Evaluation in realtime](images/coloredit.gif)

### Generate data from an expression

![Debug](images/gendata.gif)


## Release Notes

## New in 1.10
- Profiler, with the `Inside the Amiga` view
- `machine` setting to choose the Amiga to emulate
- New examples in the example workspace
- Debugging with the official WinUAE 6.1 or later
- vasm, vlink and the adftools compiled to WebAssembly

## New in 1.9
- *LinuxJedi* Debugging with the [Copperline](https://github.com/CopperlineHQ/Copperline) emulator
- Syntax coloring rewritten
- Register bits marked in the hover documentation
- Formatter option `amiga-assembly.format.spaceAfterComma`
- `@` local labels, local labels folding
- Bug fixes

## New in 1.8
- *grahambates* new FS-UAE / WINUAE versions
- *grahambates* BLTCON Helper
- binaries are embedded in the extension
- Bug fixes

## New in 1.6
- *grahambates* Use of external debugger
- *grahambates* Conditional breakpoints
- *grahambates* Log points
- *grahambates* Custom registers in variables list, including named sub-fields for specific bit ranges
- *grahambates* Additional formats for variables, including signed and size variants
- *grahambates* Label offset annotations for address registers

## 1.4 (1.3 pre-release)
- Fix binaries download issues
- Substitute variables in config args by *grahambates*
- Use of default vscode disassembly view non source debugging
- Bug fixes

## 1.2 (1.1 pre-release)
- Memory read/write/readwrite watch breakpoint on WinUAE
- Completion, outline, documentation improvements by *grahambates*
- Add documentation for compiler directives
- Extension compressed with webpack (faster loading time)
- Bug fixes

## 1.0
- Build sequence review with output displayed
- Selection of display format for variables
- Add a "Run current file" launch configuration
- Able to change the filename from GENCOP
- Add command to download the example project workspace
- Automatically download binaries
- Right click to add a memory dump in the watch window
- Include files reference/autocomplete
- Provide standard vscode tasks 
- Bug fixes

## 0.21.3
- Bug fixes
## 0.21.2
- Compatibility fix for vscode 1.56
## 0.21.1
- Bug fixes

## 0.21
- Integration WinUAE (custom build)
- Show CCR codes (Status register)
- Bug fixes

## 0.20
- Better instruction's documentation
- Bug fixes

## 0.19.1
- Bug fixes

## 0.19.0
- Generate Boot Block Code and integrate it to ADF file
- Modify marked data with expression or defaults
- Vasm can be completely disabled
- Register addresses in hover data
- Add Bitwise operators to calculations &(AND), |(OR), ^|(XOR), <<(Left shift), >>(Sign-propagating right shift), >>>(Zero-fill right shift), ~(NOT)
- Modify build dir location
- Add "step out" command in debugger
- Bug fixes

## 0.18.2
- Bug fixes

## 0.18.1
- Bug fixes

## 0.18.0
- Numerical popups with parametrized format and ASCII representation
- Format a document with TABs
- Enhanced formatting for generated data: dc.w $0 -> dc.w $0000
- Gdb protocol review (new fs-uae binaries)
- Bug fixes

## 0.17.0
- Stack frame indicating C source files (basic implementation)
- Documentation for core amiga libraries (diskfont, dos, exec, graphics, intuition)
- Registers documentation enhanced
- Documentation table of contents
- Set the entry point for vlink linker
- Completion for variable and library functions in assembly
- Bug fixes

## 0.16.0
- View an IFF/ILBM file (use of ilbm.js from Matthias Wiesmann)

## 0.15.0
- Generate data from an expression
- Set the name of the generated ADF file

## 0.14.0
- Copper debugging
- Bug fixes

## 0.13.0
- Display used/free registers in selected code block
- Hierarchical Outline

## 0.12.0
- Evaluate variables values
- Set a preferred comment and/or instruction position while formatting a source
- Provide outline information

## 0.11.0
- Create an ADF disk with the command *Amiga Assembly: Create ADF file* (uses ADFTools and ADFlib : new binaries needed)
- Bug fixes

### 0.10.2
- Variable assignment text format
- Bug fixes

### 0.10.1
- Formatter fixes (macros)
- Vasm error parsing fixes

### 0.10.0
- Copper disassembly
- Print memory addresses in custom registries (dffxxx)
- Bug fixes

### 0.9.0
- Show disassembled code in editor for stack trace selection without source, breakpoints on disassembled code
- Better error messages on bad settings and launch parameters
- Bug fixes

### 0.8.0
- Find the definition of a symbol and references
- Accepts octal numbers
- Bug fixes 

### 0.7.0
- Run and Debug with FS-UAE
- Disassemble a file

### 0.6.2
- Bug fixes (see changelog)

### 0.6.0
- Integration of VASM : build and diagnostics in the editor
- Integration of VLINK : linking the executable
- Updated m68k instruction set documentation (contribution from [Stephen Moody](https://github.com/SteveMoody73))
- Bug fixes (see changelog)

### 0.5.0
- Color provider
- Added documentation for CIAA and CIAB
- Shows the values set to the registers
- Show values in decimal / hexadecimal and binary
- Calculator

### 0.4.0
- Format selection of document
- Format on typing
- Configurable default spacings

### 0.3.0
- Short documentation as hover over the commands and registers

### 0.2.0
- Initial release of Amiga Assembly
- Editor Highlights
- Document Formatting

## Misc credits
See the [WIKI](https://github.com/prb28/vscode-amiga-assembly/wiki) for detailed credits.

## Misc License
The build uses [vasm](http://www.compilers.de/vasm.html) by Dr. Volker Barthelmann, compiled to WebAssembly. vasm is copyright 2002-2026 by Volker Barthelmann: it may be redistributed without modifications and used for non-commercial purposes; commercial usage is allowed when the target CPU is M68k and the target OS is AmigaOS. It is not covered by the license of this extension: the complete text is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Similar terms apply to the two other tools compiled to WebAssembly: [vlink](http://sun.hasenbraten.de/vlink/), copyright 1995-2026 by Frank Wille (commercial usage allowed when the target OS is AmigaOS/68k), and [vbcc](http://www.compilers.de/vbcc.html), copyright 1995-2025 by Volker Barthelmann (commercial usage allowed when the target CPU is M68k and the target OS is AmigaOS). vbcc contains the preprocessor ucpp, copyright 1999, 2000 by Thomas Pornin.

The licenses of the bundled third party code are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The profile viewer comes from [vscode-amiga-debug](https://github.com/BartmanAbyss/vscode-amiga-debug) by Bartman/Abyss (GPL-3.0).

Amiga and the boing ball are licensed by [Cloanto Coporation](https://cloanto.com)