import { DebugProtocol } from '@vscode/debugprotocol';
import * as vscode from 'vscode';
import {
    UAEDebugSession as Base,
    LaunchRequestArguments as BaseLaunchRequestArguments,
    MemoryFormat,
} from 'uae-dap';
import { substituteVariables } from './configVariables';
import { ConfigurationHelper } from './configurationHelper';
import { DataBreakpointSizesStorage } from './breakpointStorage';
import { ExtensionState } from './extension';
import { VASMCompiler } from './vasm';
import { ExecutorHelper } from './execHelper';
import * as fs from 'fs';
import * as os from 'os';
import * as winston from 'winston';
import { VasmOptions, VasmSourceConstantResolver } from 'uae-dap/out/src/vasm';
import { SourceConstantResolver } from 'uae-dap/out/src/variableManager';
import { parseHunksFromFile } from 'uae-dap/out/src/amigaHunkParser';
import { parseVlinkMappingsFile } from 'uae-dap/out/src/vlinkMappingsParser';
import { Threads } from 'uae-dap/out/src/hardware';
import * as path from 'path';
import { captureProfile, checkCpuCycles, readMemory } from './profiler/capture';
import { ProfileBuilder, profileFiles } from './profiler/profileBuilder';
import { PROFILE_REQUEST, ProfileRequestArguments } from './profiler/profileCommand';
import { ProgramSymbols } from './profiler/programSymbols';

/**
 * Reads the constants (EQU / =) of the sources with vasm, as uae-dap does: with the vasm compiled to WebAssembly
 * of the extension, or with the binary set in the launch configuration.
 * The vasm binary for Windows writes CRLF line endings, which make uae-dap read the names with a leading '\n':
 * the names are trimmed.
 */
export class TrimmedSourceConstantResolver extends VasmSourceConstantResolver {
    constructor(private readonly options: VasmOptions = {}) {
        super(options);
    }

    async getSourceConstants(sourceFiles: string[]): Promise<Record<string, number>> {
        if (!this.options.binaryPath) {
            return this.options.parseSource === false ? {} : this.getSourceConstantsWithWasm(sourceFiles);
        }
        const constants = await super.getSourceConstants(sourceFiles);
        return Object.fromEntries(Object.entries(constants).map(([name, value]) => [name.trim(), value]));
    }

    private async getSourceConstantsWithWasm(sourceFiles: string[]): Promise<Record<string, number>> {
        const vasm = ExecutorHelper.loadWasmTool(path.join(ExtensionState.getCurrent().getResourcesPath(), VASMCompiler.WASM_MODULE));
        const constants: Record<string, number> = {};
        const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'amiga-constants-'));
        try {
            const output = path.join(directory, 'constants');
            for (const source of sourceFiles) {
                // The 'test' output of vasm lists the symbols
                const { exitCode, stderr } = await vasm.run([...(this.options.args ?? []), '-Ftest', '-quiet', '-o', output, source]);
                if (exitCode !== 0) {
                    winston.error(`Error reading the constants of ${source}: ${stderr}`);
                    continue;
                }
                const text = await fs.promises.readFile(output, 'latin1');
                for (const match of text.matchAll(/^(\S+) EXPR\((-?\d+)=0x[0-9a-f]+\) (UNUSED )?EQU/gm)) {
                    constants[match[1]] = parseInt(match[2], 10);
                }
            }
        } finally {
            await fs.promises.rm(directory, { recursive: true, force: true });
        }
        return constants;
    }
}

export interface LaunchRequestArguments extends BaseLaunchRequestArguments {
    // Compatibility with original config
    options?: string[];
    emulator?: string;
    type: 'fs-uae' | 'winuae' | 'uae-run' | 'amiga-assembly';
}

/**
 * Prepare launch request args from extension to be passed to adapter
 */
export function prepareLaunchRequestArgs(
    originalArgs: LaunchRequestArguments
): BaseLaunchRequestArguments {
    const args = {
        ...originalArgs,
    };

    // Map original vscode-amiga-assembly launch args schema to uae-dap args
    if (args.options && !args.emulatorArgs) {
        args.emulatorArgs = args.options;
    }
    if (args.emulator && !args.emulatorBin) {
        args.emulatorBin = substituteVariables(args.emulator);
    }
    if (args.type && !args.emulatorType && (args.type === 'fs-uae' || args.type === 'winuae')) {
        args.emulatorType = args.type;
    }
    if (args.type === 'uae-run') {
        args.noDebug = true;
    }

    args.memoryFormats = memoryFormatsFromSettings();

    return args;
}

/**
 * Memory format settings for the launch request.
 * These are stored in config as an expression, but the launch request expects them as MemoryFormat objects so they
 * need to be parsed. An empty setting is left out, and one that fails to parse is reported and left out.
 */
export function memoryFormatsFromSettings(): Record<string, MemoryFormat> {
    const formats: Record<string, MemoryFormat> = {};
    for (const kind of ['watch', 'hover']) {
        const expression = ConfigurationHelper.retrieveStringPropertyInDefaultConf(
            `display.memoryFormat.${kind}`
        );
        try {
            if (expression) {
                formats[kind] = parseMemoryFormat(expression);
            }
        } catch (error) {
            vscode.window.showErrorMessage(
                `Error parsing ${kind} memory format: ${expression}`
            );
        }
    }
    return formats;
}

/**
 * The display.memoryFormat settings as the memoryFormats argument of an adapter running in another
 * process: the dumps a hover and a Watch entry on a label show. A field that parses to NaN (a format
 * without a length) is dropped, so the adapter keeps its own default for it.
 */
export function definedMemoryFormats(): Record<string, object> | undefined {
    const formats: Record<string, object> = {};
    for (const [kind, format] of Object.entries(memoryFormatsFromSettings())) {
        formats[kind] = Object.fromEntries(
            Object.entries(format).filter(([, value]) => typeof value !== 'number' || Number.isFinite(value))
        );
    }
    return Object.keys(formats).length ? formats : undefined;
}

export function parseMemoryFormat(expression: string): MemoryFormat {
    // Parse expression
    const matches =
        /m\s*(?<address>[^,]+)(,\s*(?<length>(?!(d|c|ab?|ba?)$)[^,]+))?(,\s*(?<wordLength>(?!(d|c|ab?|ba?)$)[^,]+))?(,\s*(?<rowLength>(?!(d|c|ab?|ba?)$)[^,]+))?(,\s*(?<mode>(d|c|ab?|ba?)))?/i.exec(
            expression
        );
    const groups = matches?.groups;
    if (!groups) {
        throw new Error('Expression not recognized');
    }
    return {
        length: parseInt(groups.length),
        wordLength: groups.wordLength ? parseInt(groups.wordLength) : 2,
        rowLength: groups.rowLength ? parseInt(groups.rowLength) : 4,
        mode: groups.mode ?? 'ab',
    };
}

export class DebugSession extends Base {
    protected static BREAKPOINT_EVENT_SET = false;
    /** Current memory display pc */
    protected currentMemoryViewPc = -1;
    protected dataBreakpointStorage = new DataBreakpointSizesStorage();
    /** Program of the session, for the profiler */
    private program?: string;
    private mappings?: string;
    private running = false;
    private profiling = false;

    protected async onCpuFrame(address: number): Promise<void> {
        super.onCpuFrame(address);
        if (address !== this.currentMemoryViewPc) {
            this.currentMemoryViewPc = address;
            const dLines = await this.disassemblyManager().disassemble({
                memoryReference: address.toString(),
                instructionCount: 25,
            });
            await vscode.commands.executeCommand(
                'disassembledMemory.setDisassembledMemory',
                dLines
            );
        }
    }

    protected getSourceConstantResolver(args: BaseLaunchRequestArguments): SourceConstantResolver {
        return new TrimmedSourceConstantResolver(args.vasm);
    }

    protected launchRequest(
        response: DebugProtocol.LaunchResponse,
        args: LaunchRequestArguments
    ): Promise<void> {
        return super.launchRequest(response, prepareLaunchRequestArgs(args));
    }

    protected async launchOrAttach(
        response: DebugProtocol.Response,
        args: BaseLaunchRequestArguments,
        startEmulator?: boolean,
        debug?: boolean
    ): Promise<void> {
        this.program = args.program;
        this.mappings = args.mappings;
        return super.launchOrAttach(response, args, startEmulator, debug);
    }

    // The emulator can only be asked for a profile when it is stopped: its state is followed

    protected configurationDoneRequest(response: DebugProtocol.ConfigurationDoneResponse): void {
        this.running = !this.stopOnEntry;
        super.configurationDoneRequest(response);
    }

    protected async continueRequest(response: DebugProtocol.ContinueResponse): Promise<void> {
        this.running = true;
        return super.continueRequest(response);
    }

    protected sendStoppedEvent(threadId: number, reason: string, preserveFocusHint?: boolean): void {
        this.running = false;
        super.sendStoppedEvent(threadId, reason, preserveFocusHint);
    }

    protected async customRequest(command: string, response: DebugProtocol.Response, args: unknown): Promise<void> {
        if (command === PROFILE_REQUEST) {
            return this.handleAsyncRequest(response, async () => {
                response.body = { file: await this.profile(args as ProfileRequestArguments) };
            });
        }
        return super.customRequest(command, response, args);
    }

    /**
     * Captures a profile and writes its files. A running program is stopped during the capture.
     * @returns the file to open
     */
    private async profile({ frames, output }: ProfileRequestArguments): Promise<string> {
        if (this.profiling) {
            throw new Error('A profile is already being captured.');
        }
        if (!this.program && !this.mappings) {
            throw new Error('The profiler needs the program: it is not available for a floppy without its sources.');
        }
        this.profiling = true;
        const resume = this.running;
        try {
            let capture;
            const fastCode = new Map<number, Buffer>();
            const hunks = this.mappings
                ? await parseVlinkMappingsFile(this.mappings)
                : await parseHunksFromFile(this.program ?? '');
            if (resume) {
                await this.gdb.pause(Threads.CPU);
            }
            try {
                capture = await captureProfile(this.gdb, frames);
                checkCpuCycles(capture);
                const { segments } = new ProgramSymbols(hunks, capture.sections);
                for (const { address, size, code } of segments) {
                    if (code && !capture.readMemory(address, size)) {
                        fastCode.set(address, await readMemory(this.gdb, address, size));
                    }
                }
            } finally {
                if (resume) {
                    await this.gdb.continueExecution(Threads.CPU);
                }
            }
            const symbols = new ProgramSymbols(hunks, capture.sections, this.program && path.dirname(this.program));
            const builder = new ProfileBuilder(capture, symbols, fastCode);
            const profiles = builder.build();
            for (const [name, content] of profileFiles(profiles, path.basename(output), builder.summarize(profiles))) {
                await fs.promises.writeFile(path.join(path.dirname(output), name), content);
            }
            return `${output}.amigaprofile`;
        } finally {
            this.profiling = false;
        }
    }

    /**
     * Prompt the user for the size in bytes for a data breakpoint
     */
    protected async getDataBreakpointSize(
        address: string,
        variable: string
    ): Promise<number> {
        const input = await vscode.window.showInputBox(<vscode.InputBoxOptions>{
            prompt: `Enter the size in bytes to watch starting at address '${address}' (variable: '${variable}')`,
            value: '2',
            validateInput: (value: string) => {
                if (!Number.isInteger(parseInt(value))) {
                    return 'The value must be an integer.';
                }
                if (!value) {
                    return 'Size must be at lest one byte.';
                }
                return null;
            },
        });
        return input ? parseInt(input) : 2;
    }
}
