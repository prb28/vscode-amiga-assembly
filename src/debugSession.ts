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
import * as fs from 'fs';
import { VasmSourceConstantResolver } from 'uae-dap/out/src/vasm';
import { SourceConstantResolver } from 'uae-dap/out/src/variableManager';

/**
 * Reads the constants (EQU / =) of the sources with vasm, as uae-dap does.
 * The vasm binary for Windows writes CRLF line endings, which make uae-dap read the names with a leading '\n':
 * the names are trimmed.
 */
export class TrimmedSourceConstantResolver extends VasmSourceConstantResolver {
    async getSourceConstants(sourceFiles: string[]): Promise<Record<string, number>> {
        const constants = await super.getSourceConstants(sourceFiles);
        return Object.fromEntries(Object.entries(constants).map(([name, value]) => [name.trim(), value]));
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

    // uae-dap reads the source constants (EQU / =) with vasm, using its wasm build by default. On Windows that
    // build cannot open absolute paths, so no constant is found and hovering one shows 'undefined'.
    // Use the vasm binary of the extension instead, unless the launch config sets one.
    if (!args.vasm?.binaryPath) {
        const binaryPath = defaultVasmBinaryPath();
        if (binaryPath) {
            args.vasm = { ...args.vasm, binaryPath };
        }
    }

    return args;
}

/**
 * Path of the vasm binary used by the build, or undefined when it is not found
 */
export function defaultVasmBinaryPath(): string | undefined {
    const command = substituteVariables(VASMCompiler.DEFAULT_BUILD_CONFIGURATION.command, true, {
        extensionState: ExtensionState.getCurrent(),
    });
    const candidates = process.platform === 'win32' ? [`${command}.exe`, command] : [command];
    return candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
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
