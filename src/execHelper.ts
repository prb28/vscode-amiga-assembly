import * as cp from 'child_process';
import { createRequire } from 'module';
import * as vscode from 'vscode';
import * as path from 'path';
import { ExtensionState } from './extension';
import { workspace, Uri } from 'vscode';
import * as winston from 'winston';
import { SymbolFile } from './symbols';
import { substituteVariables } from './configVariables';

export class ICheckResult {
    file = "";
    parentFile = "";
    line = -1;
    col = 0;
    msg = "";
    msgData = "";
    severity = "error";
    parentFileLine = -1;
}

export interface ExecutorParser {
    parse(text: string): ICheckResult[];
}

/**
 * Result of a run of a tool compiled to WebAssembly
 */
export interface WasmToolResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/**
 * A tool compiled to WebAssembly: a Node.js module (with its .wasm file beside it)
 * exporting a run function, like vasm built with its Makefile.wasm.
 */
export interface WasmTool {
    run(args: string[], options?: { cwd?: string }): Promise<WasmToolResult>;
}

export class ExecutorHelper {
    /**
     * Runs the given tool and returns errors/warnings that can be fed to the Problems Matcher
     * @param args Arguments to be passed while running given tool
     * @param cwd cwd that will passed in the env object while running given tool
     * @param severity error or warning
     * @param useStdErr If true, the stderr of the output of the given tool will be used, else stdout will be used
     * @param cmd The path and name of the tool to run
     * @param printUnexpectedOutput If true, then output that doesn't match expected format is printed to the output channel
     * @param parser Parser for the output
     * @param logEmitter Log event emitter
     */
    runTool(args: string[], cwd: string | null, severity: string, useStdErr: boolean, cmd: string, env: NodeJS.ProcessEnv | undefined, printUnexpectedOutput: boolean, parser: ExecutorParser | null, token?: vscode.CancellationToken, logEmitter?: vscode.EventEmitter<string>): Promise<ICheckResult[]> {
        return new Promise((resolve, reject) => {
            // Without a shell, node passes each argument as is: paths with spaces, quotes, '&', '%', '$'... are safe
            // A Windows batch file can only be run through cmd.exe
            const useShell = ExecutorHelper.needsShell(cmd);
            const options: cp.ExecFileOptionsWithBufferEncoding = {
                env: env,
                encoding: null,
                shell: useShell
            };
            if (cwd) {
                options.cwd = cwd;
            }
            const execCmd = useShell ? ExecutorHelper.quoteForCmd(cmd) : cmd;
            const execArgs = useShell ? args.map(ExecutorHelper.quoteForCmd) : args;

            const p = cp.execFile(execCmd, execArgs, options, (err, stdout, stderr) => {
                try {
                    if (err && err.code === 'ENOENT') {
                        const errorMessage = `Cannot find ${cmd} : ${err.message}`;
                        if (logEmitter) {
                            logEmitter.fire(errorMessage + '\r\n');
                        }
                        throw new Error(errorMessage);
                    }
                    resolve(this.processToolOutput(!!err, stdout, stderr, cwd, useStdErr, cmd, args, parser, logEmitter));
                } catch (e) {
                    reject(new Error(e));
                }
            });
            this.addKillToCancellationToken(p, token);
        });
    }

    /**
     * Runs the given tool compiled to WebAssembly in the extension host, and returns
     * errors/warnings like runTool
     * @param modulePath Path of the JavaScript module of the tool (its .wasm file is beside it)
     * @param args Arguments to be passed while running given tool
     * @param cwd Directory for the relative paths
     * @param useStdErr If true, the stderr of the output of the given tool will be used, else stdout will be used
     * @param parser Parser for the output
     * @param logEmitter Log event emitter
     */
    async runWasmTool(modulePath: string, args: string[], cwd: string | null, useStdErr: boolean, parser: ExecutorParser | null, logEmitter?: vscode.EventEmitter<string>): Promise<ICheckResult[]> {
        const name = path.basename(modulePath).replace(/\.js$/, '');
        let result: WasmToolResult;
        try {
            result = await ExecutorHelper.loadWasmTool(modulePath).run(args, cwd ? { cwd } : {});
        } catch (e) {
            const errorMessage = `Cannot run ${name} : ${e.message}`;
            winston.error(errorMessage);
            if (logEmitter) {
                logEmitter.fire(errorMessage + '\r\n');
            }
            throw new Error(errorMessage, { cause: e });
        }
        return this.processToolOutput(result.exitCode !== 0, result.stdout, result.stderr, cwd, useStdErr, name, args, parser, logEmitter);
    }

    /**
     * Runs the given tool compiled to WebAssembly in the extension host, and returns its output
     * (stdout then stderr: the adftools write their messages on both)
     * @param modulePath Path of the JavaScript module of the tool (its .wasm file is beside it)
     * @param args Arguments to be passed while running given tool
     * @param cwd Directory for the relative paths
     */
    async runWasmToolRetrieveOutput(modulePath: string, args: string[], cwd: string | null): Promise<string> {
        const name = path.basename(modulePath).replace(/\.js$/, '');
        let result: WasmToolResult;
        try {
            result = await ExecutorHelper.loadWasmTool(modulePath).run(args, cwd ? { cwd } : {});
        } catch (e) {
            const errorMessage = `Cannot run ${name} : ${e.message}`;
            winston.error(errorMessage);
            throw new Error(errorMessage, { cause: e });
        }
        winston.info([name, ...args].join(' '));
        winston.info(result.stdout + result.stderr);
        return result.stdout + result.stderr + '\n';
    }

    /**
     * Checks if the tool compiled to WebAssembly is used: when no command is set, or when the command is the one
     * of the binaries folder of the extension. The executables it had (written in many tasks.json) are replaced
     * by launchers of the same WebAssembly tools, for the terminals and the makefiles.
     * @param command Command set in the configuration
     * @param tool Name of the tool
     */
    static usesWasm(command: string | undefined, tool: string): boolean {
        if (!command?.trim()) {
            return true;
        }
        const state = ExtensionState.getCurrent();
        const file = substituteVariables(command, true, { extensionState: state }).trim().replace(/^"(.*)"$/, '$1').replace(/\.(exe|cmd)$/i, '');
        return path.relative(path.join(state.getResourcesPath(), 'bin', process.platform, tool), file) === '';
    }

    private static readonly wasmTools = new Map<string, WasmTool>();

    /**
     * Loads (once) the module of a tool compiled to WebAssembly.
     * It is loaded at run time, from the disk: not bundled by webpack.
     * @param modulePath Path of the JavaScript module of the tool
     */
    static loadWasmTool(modulePath: string): WasmTool {
        let tool = ExecutorHelper.wasmTools.get(modulePath);
        if (!tool) {
            tool = createRequire(modulePath)(modulePath) as WasmTool;
            ExecutorHelper.wasmTools.set(modulePath, tool);
        }
        return tool;
    }

    /**
     * Logs the output of a tool and parses it
     * @param err True if the tool exited with an error
     * @param stdout Standard output
     * @param stderr Error output
     * @param cwd Working directory
     * @param useStdErr If true, the stderr of the output of the given tool will be used, else stdout will be used
     * @param cmd The path and name of the tool
     * @param args Arguments of the tool
     * @param parser Parser for the output
     * @param logEmitter Log event emitter
     */
    private processToolOutput(err: boolean, stdout: Buffer | string, stderr: Buffer | string, cwd: string | null, useStdErr: boolean, cmd: string, args: string[], parser: ExecutorParser | null, logEmitter?: vscode.EventEmitter<string>): ICheckResult[] {
        if (stdout) {
            winston.info(stdout.toString());
            console.log(stdout);
        }
        if (stderr) {
            winston.info(stderr.toString());
        }
        console.log(stderr);
        if (err && stderr && !useStdErr) {
            const errorMessage = ['Error while running tool:', cmd, ...args].join(' ');
            winston.info(errorMessage);
            if (logEmitter) {
                logEmitter.fire(errorMessage + '\r\n');
            }
            throw new Error(errorMessage);
        }
        const message = [cwd + '>Finished running tool:', cmd, ...args].join(' ');
        winston.info(message);
        if (logEmitter) {
            logEmitter.fire([cmd, ...args].join(' ') + '\r\n');
        }

        let ret: ICheckResult[] = [];
        if (stdout || (useStdErr && stderr)) {
            let text = ""
            if (stdout) {
                text += stdout.toString()
            }
            if (useStdErr && stderr) {
                text += stderr.toString()
            }
            if (logEmitter) {
                text = text.replace(/\n/g, '\r\n');
                logEmitter.fire(text + '\r\n');
            }
            if (parser) {
                ret = parser.parse(text);
            }
        }
        winston.info('');
        if (err && useStdErr && stderr && ret.length === 0) {
            // The tool failed and its output is not a diagnostic (e.g. tool not found)
            const errorMessage = `Error while running tool: ${cmd} : ${stderr.toString().trim()}`;
            winston.error(errorMessage);
            throw new Error(errorMessage);
        }
        return ret;
    }

    /**
     * A Windows batch file (.bat, .cmd) cannot be run without a shell
     * @param cmd The path and name of the tool to run
     * @param platform Platform (for tests)
     */
    static needsShell(cmd: string, platform: string = process.platform): boolean {
        return platform === 'win32' && /\.(bat|cmd)"?$/i.test(cmd.trim());
    }

    /**
     * Quotes an argument for cmd.exe if it contains spaces or characters interpreted by cmd.exe
     * @param arg Argument
     */
    static quoteForCmd(arg: string): string {
        if (arg.length === 0) {
            return '""';
        }
        if (arg.startsWith('"') && arg.endsWith('"') && arg.length > 1) {
            return arg;
        }
        return /[\s&|<>^()%!,;=]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
    }

    /**
     * Add a kill call when cancellation token is called
     * @param p Child process
     * @param token Cancellation token
     */
    private addKillToCancellationToken(p: cp.ChildProcess, token?: vscode.CancellationToken) {
        if (token) {
            token.onCancellationRequested(() => {
                if (p?.pid) {
                    this.killTree(p.pid);
                }
            });
        }
    }

    /**
     * Runs the given tool and returns the stdout
     * @param args Arguments to be passed while running given tool
     * @param cwd cwd that will passed in the env object while running given tool
     * @param cmd The path and name of the tool to run
     * @param env Environment variables
     * @param token Cancellation token
     */
    runToolRetrieveStdout(args: string[], cwd: string | null, cmd: string, env: NodeJS.ProcessEnv | undefined, token?: vscode.CancellationToken): Promise<string> {
        return new Promise((resolve, reject) => {
            const options: cp.ExecFileOptions = {
                env: env
            };
            if (cwd) {
                options.cwd = cwd;
            }
            const p = cp.execFile(cmd, args, options, (err, stdout) => {
                try {
                    let bufferOut = "";
                    if (err) {
                        if (err.code === 'ENOENT') {
                            throw new Error(`Cannot find ${cmd}`);
                        } else if (err.message) {
                            bufferOut += err.message;
                        }
                    }
                    if (stdout) {
                        bufferOut += stdout.toString() + '\n';
                    }
                    resolve(bufferOut);
                } catch (e) {
                    reject(new Error(e));
                }
            });
            this.addKillToCancellationToken(p, token);
        });
    }

    async handleDiagnosticErrors(document: vscode.TextDocument | undefined, errors: ICheckResult[], diagnosticSeverity?: vscode.DiagnosticSeverity): Promise<void> {
        const diagnosticMap: Map<string, Map<vscode.DiagnosticSeverity, vscode.Diagnostic[]>> = new Map();
        for (const error of errors) {
            if (error.line <= 0) {
                vscode.window.showErrorMessage(error.msg);
            } else {
                let canonicalFile;
                if (document?.fileName.endsWith(error.file)) {
                    canonicalFile = document.uri.toString();
                } else {
                    canonicalFile = vscode.Uri.file(error.file).toString();
                }
                let startColumn = 0;
                let endColumn = 1;
                const perErrorDiagnostics: Array<vscode.Diagnostic> = [];
                if ((document) && ((document.uri.toString() === canonicalFile) || error.parentFile)) {
                    let text = "";
                    // Processing path of included files
                    if (error.parentFile) {
                        const definitionHandler = ExtensionState.getCurrent().getDefinitionHandler();
                        const includedFiles = await definitionHandler.getIncludedFiles(document.uri);
                        const errorFilename = path.parse(error.file).base;
                        for (const filename of includedFiles) {
                            if (filename.endsWith(errorFilename)) {
                                canonicalFile = filename;
                                break;
                            }
                        }
                        // Open the document to get the text
                        const sourceDocument = await workspace.openTextDocument(Uri.file(canonicalFile));
                        if (sourceDocument) {
                            const sErrorLine = error.line - 1;
                            if (sourceDocument.lineCount > sErrorLine) {
                                const newRange = new vscode.Range(sErrorLine, 0, sErrorLine, sourceDocument.lineAt(sErrorLine).range.end.character + 1);
                                text = sourceDocument.getText(newRange);
                            } else {
                                winston.error(`Invalid error message: '${error.msg}'`);
                            }
                        }

                    } else {
                        const sErrorLine = error.line - 1;
                        if (document.lineCount > sErrorLine) {
                            const newRange = new vscode.Range(sErrorLine, 0, sErrorLine, document.lineAt(sErrorLine).range.end.character + 1);
                            text = document.getText(newRange);
                        } else {
                            winston.error(`Invalid error message: '${error.msg}'`);
                        }
                    }
                    const match = /^(\s*).*(\s*)$/.exec(text);
                    if (match) {
                        const leading = match[1];
                        const trailing = match[2];
                        if (!error.col) {
                            startColumn = leading.length;
                        } else {
                            startColumn = error.col - 1; // range is 0-indexed
                        }
                        endColumn = text.length - trailing.length;
                    }
                } else if (error.msg.includes("undefined symbol")) {
                    // parse of the symbol
                    const pos = error.msg.indexOf("undefined symbol");
                    if (pos > 0) {
                        let hasUnderScore = false;
                        let symbol = error.msg.substring(pos + 17).trim();
                        if (symbol.endsWith(".")) {
                            symbol = symbol.substring(0, symbol.length - 1);
                        }
                        if (symbol.startsWith("_")) {
                            symbol = symbol.substring(1, symbol.length);
                            hasUnderScore = true;
                        }
                        // search in file
                        const sFile = new SymbolFile(Uri.file(error.file));
                        await sFile.readFile();
                        for (const fSymbol of sFile.getReferredSymbols()) {
                            if (fSymbol.getLabel() == symbol) {
                                const symbolErrorSeverity = this.mapSeverityToVSCodeSeverity(error.severity);
                                let range = fSymbol.getRange();
                                if (hasUnderScore && range.start.character > 0) {
                                    range = new vscode.Range(new vscode.Position(range.start.line, range.start.character - 1), range.end);
                                }
                                perErrorDiagnostics.push(new vscode.Diagnostic(range, error.msg, symbolErrorSeverity));
                            }
                        }
                    }
                }
                const errorRange = new vscode.Range(error.line - 1, startColumn, error.line - 1, endColumn);
                const errorSeverity = this.mapSeverityToVSCodeSeverity(error.severity);
                const diagnostic = new vscode.Diagnostic(errorRange, error.msg, errorSeverity);
                let diagnostics = diagnosticMap.get(canonicalFile);
                if (!diagnostics) {
                    diagnostics = new Map<vscode.DiagnosticSeverity, vscode.Diagnostic[]>();
                }
                let diag = diagnostics.get(errorSeverity);
                if (!diag) {
                    diag = [];
                    diagnostics.set(errorSeverity, diag);
                }
                if (perErrorDiagnostics.length > 0) {
                    for (const d of perErrorDiagnostics) {
                        diag.push(d);
                    }
                } else {
                    diag.push(diagnostic);
                }
                diagnosticMap.set(canonicalFile, diagnostics);
            }
        }

        for (const [file, diagMap] of diagnosticMap) {
            let fileUri: vscode.Uri;
            if (file.startsWith("file:")) {
                fileUri = vscode.Uri.parse(file);
            } else {
                fileUri = vscode.Uri.file(file);
            }
            const warningDiagnosticCollection = ExtensionState.getCurrent().getWarningDiagnosticCollection();
            const errorDiagnosticCollection = ExtensionState.getCurrent().getErrorDiagnosticCollection();
            if (diagnosticSeverity === undefined || diagnosticSeverity === vscode.DiagnosticSeverity.Error) {
                const newErrors = diagMap.get(vscode.DiagnosticSeverity.Error);
                let existingWarnings = warningDiagnosticCollection.get(fileUri);
                errorDiagnosticCollection.set(fileUri, newErrors);

                // If there are warnings on current file, remove the ones equal to new errors
                if (newErrors && existingWarnings) {
                    const errorLines = newErrors.map(x => x.range.start.line);
                    existingWarnings = existingWarnings.filter(x => errorLines.indexOf(x.range.start.line) === -1);
                    if (existingWarnings.length > 0) {
                        warningDiagnosticCollection.set(fileUri, existingWarnings);
                    }
                }
            }
            if (diagnosticSeverity === undefined || diagnosticSeverity === vscode.DiagnosticSeverity.Warning) {
                const existingErrors = errorDiagnosticCollection.get(fileUri);
                let newWarnings = diagMap.get(vscode.DiagnosticSeverity.Warning);

                // If there are errors on current file, ignore the new warnings similar with them
                if (existingErrors && newWarnings) {
                    const errorLines = existingErrors.map(x => x.range.start.line);
                    newWarnings = newWarnings.filter(x => errorLines.indexOf(x.range.start.line) === -1);
                }

                warningDiagnosticCollection.set(fileUri, newWarnings);
            }
        }
    }


    mapSeverityToVSCodeSeverity(sev: string): vscode.DiagnosticSeverity {
        switch (sev) {
            case 'error': return vscode.DiagnosticSeverity.Error;
            case 'warning': return vscode.DiagnosticSeverity.Warning;
            default: return vscode.DiagnosticSeverity.Error;
        }
    }

    getWorkspaceFolderPath(fileUri: vscode.Uri): string {
        if (fileUri) {
            const wFolder = vscode.workspace.getWorkspaceFolder(fileUri);
            if (wFolder) {
                return wFolder.uri.fsPath;
            }
        }
        // fall back to the first workspace
        const folders = vscode.workspace.workspaceFolders;
        if (folders?.length) {
            return folders[0].uri.fsPath;
        }
        return ".";
    }

    killProcess(p: cp.ChildProcess): void {
        if (p) {
            try {
                p.kill();
            } catch (e) {
                winston.error(`Error killing process '${e}'`);
            }
        }
    }

    killTree(processId: number): void {
        if (process.platform === 'win32') {
            const TASK_KILL = 'C:\\Windows\\System32\\taskkill.exe';

            // when killing a process in Windows its child processes are *not* killed but become root processes.
            // Therefore we use TASKKILL.EXE
            try {
                winston.info(`Killing process with command ${TASK_KILL} /F /T /PID ${processId}'`);
                cp.execSync(`${TASK_KILL} /F /T /PID ${processId}`);
            } catch (err) {
                winston.error(`Error killing process '${err}'`);
            }
        } else {
            // on linux and OS X we kill the process
            try {
                winston.info(`Killing process with command 'kill -9 ${processId}'`);
                cp.spawnSync('kill', ['-9', processId.toString(), '>', '/dev/null', '2>&1']);
            } catch (err) {
                winston.error(`Error killing process '${err}'`);
            }
        }
    }
}