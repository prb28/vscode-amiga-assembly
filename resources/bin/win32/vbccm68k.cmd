@echo off
rem Runs vbccm68k compiled to WebAssembly (resources/wasm), with the Node.js of VS Code in its terminals
setlocal
if not defined VBCC set "VBCC=%~dp0."
if not defined AMIGA_ASSEMBLY_NODE set "AMIGA_ASSEMBLY_NODE=node"
set ELECTRON_RUN_AS_NODE=1
"%AMIGA_ASSEMBLY_NODE%" "%~dp0..\..\wasm\vbccm68k_wasm.js" %*
