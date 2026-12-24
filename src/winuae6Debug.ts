import * as path from 'path';
import * as vscode from 'vscode';
import { definedMemoryFormats, LaunchRequestArguments, prepareLaunchRequestArgs } from './debugSession';

/** The uae-dap adapter bundled by webpack beside the extension */
const ADAPTER_FILE = 'uaeDapAdapter.js';

/**
 * Official WinUAE, version 6.1 or later, debugged with its own GDB server.
 * The uae-dap adapter runs in its own process: it can be replaced by one started from its sources
 * with "debugServer": <port> in the launch configuration.
 */
export class WinUae6ConfigurationProvider implements vscode.DebugConfigurationProvider {
    resolveDebugConfigurationWithSubstitutedVariables(
        _folder: vscode.WorkspaceFolder | undefined,
        config: vscode.DebugConfiguration
    ): vscode.DebugConfiguration {
        if (config.emulatorType !== 'winuae6') {
            return config;
        }
        // The code of a floppy can be disassembled without its program
        if (!config.floppy && (typeof config.program !== 'string' || !config.program.trim())) {
            throw new Error('WinUAE needs a program (the local Amiga executable) or a floppy.');
        }
        if (config.request === 'launch' && !config.emulatorBin) {
            throw new Error(
                "Set 'emulatorBin' in your launch configuration: the path of WinUAE 6.1 or later (https://www.winuae.net)."
            );
        }
        return {
            ...config,
            ...prepareLaunchRequestArgs(config as unknown as LaunchRequestArguments),
            memoryFormats: definedMemoryFormats(),
        };
    }
}

export function createWinUae6DebugAdapter(): vscode.DebugAdapterExecutable {
    // VS Code's own executable runs as Node.js: no installation is needed
    return new vscode.DebugAdapterExecutable(process.execPath, [path.join(__dirname, ADAPTER_FILE)], {
        env: { ELECTRON_RUN_AS_NODE: '1' },
    });
}
