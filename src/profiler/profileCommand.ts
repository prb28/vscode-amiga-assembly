import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { MAX_PROFILE_FRAMES } from './capture';
import { ProfileAnnotations } from './profileAnnotations';
import { ProfileEditorProvider } from './profileEditor';
import { newProfilePath, PROFILE_EXTENSION } from './profileStore';

/** Request added to the debug adapter of the bundled emulators */
export const PROFILE_REQUEST = 'amiga-assembly/profile';
const COPPERLINE_PROFILE_REQUEST = 'copperline/profile';
const COPPERLINE_THREAD_ID = 1;
const COPPERLINE_PAUSE_TIMEOUT = 5000;
const DEFAULT_MULTIPLE_FRAMES = '10';

export interface ProfileRequestArguments {
    frames: number;
    /** Path of the first file to write, without extension */
    output: string;
}

/** Emulators that can capture a profile */
type Profiler = 'uae' | 'copperline';

/**
 * @throws an error for the user when the emulator of the session cannot capture a profile
 */
export function profilerOf(configuration: vscode.DebugConfiguration): Profiler {
    if (configuration.emulatorType === 'copperline') {
        return 'copperline';
    }
    if (configuration.emulatorType === 'winuae6') {
        throw new Error(
            "The official WinUAE has no profiler. Use 'winuae', 'fs-uae' or 'copperline' as 'emulatorType' to profile."
        );
    }
    if (configuration.debugServer) {
        throw new Error("A session with 'debugServer' cannot be profiled.");
    }
    if (configuration.noDebug || configuration.type === 'uae-run') {
        throw new Error('The program must be started with the debugger to be profiled.');
    }
    return 'uae';
}

async function askFrames(): Promise<number | undefined> {
    const value = await vscode.window.showInputBox({
        prompt: `Number of frames to profile (1-${MAX_PROFILE_FRAMES})`,
        value: DEFAULT_MULTIPLE_FRAMES,
        validateInput: (text) => {
            const frames = Number(text);
            return Number.isInteger(frames) && frames >= 1 && frames <= MAX_PROFILE_FRAMES
                ? null
                : `Enter a number between 1 and ${MAX_PROFILE_FRAMES}.`;
        },
    });
    return value === undefined ? undefined : Number(value);
}

/** Result of the request of Copperline */
export interface CopperlineProfile {
    path: string;
    framesCaptured?: number;
}

/**
 * Captures a profile with Copperline, which only does it when the program is paused: a running program is paused
 * during the capture.
 * @param request sends a request to the debug adapter
 * @param resume resumes the program
 */
export async function captureCopperlineProfile(
    request: (command: string, args: unknown) => Thenable<CopperlineProfile>,
    resume: () => Thenable<unknown>,
    frames: number,
    pauseTimeout = COPPERLINE_PAUSE_TIMEOUT
): Promise<CopperlineProfile> {
    const isRunning = (error: Error) => /is running/.test(error.message);
    try {
        return await request(COPPERLINE_PROFILE_REQUEST, { frames });
    } catch (error) {
        if (!isRunning(error)) {
            throw error;
        }
    }
    await request('pause', { threadId: COPPERLINE_THREAD_ID });
    try {
        // The answer to the pause comes before the program is stopped
        const deadline = Date.now() + pauseTimeout;
        for (;;) {
            try {
                return await request(COPPERLINE_PROFILE_REQUEST, { frames });
            } catch (error) {
                if (!isRunning(error) || Date.now() >= deadline) {
                    throw error;
                }
                await new Promise((resolve) => setTimeout(resolve, 20));
            }
        }
    } finally {
        await resume();
    }
}

/** Copperline has its own capture, and writes a .cpuprofile that VS Code shows */
async function profileCopperline(session: vscode.DebugSession, frames: number): Promise<vscode.Uri> {
    try {
        const profile = await captureCopperlineProfile(
            (command, args) => session.customRequest(command, args),
            // Not a request to the adapter: VS Code would still show the program as paused
            () => vscode.commands.executeCommand('workbench.action.debug.continue'),
            frames
        );
        if (profile.framesCaptured !== undefined && profile.framesCaptured < frames) {
            vscode.window.showWarningMessage(
                `Copperline captured ${profile.framesCaptured} of the ${frames} frames. Its version 1.4.0 captures all of them.`
            );
        }
        return vscode.Uri.file(profile.path);
    } catch (error) {
        throw new Error(`Copperline: ${error.message}`, { cause: error });
    }
}

/**
 * Captures frames of the active debug session, and opens their profile
 */
export async function profileSession(frames: number): Promise<vscode.Uri | undefined> {
    const session = vscode.debug.activeDebugSession;
    if (!session) {
        throw new Error('Start a debug session to profile the program.');
    }
    const profiler = profilerOf(session.configuration);
    const uri = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Profiling ${frames} frame${frames > 1 ? 's' : ''}` },
        async () => {
            if (profiler === 'copperline') {
                return profileCopperline(session, frames);
            }
            const output = newProfilePath(session.configuration.program);
            await fs.mkdir(path.dirname(output), { recursive: true });
            const args: ProfileRequestArguments = { frames, output };
            const { file } = await session.customRequest(PROFILE_REQUEST, args);
            return vscode.Uri.file(file);
        }
    );
    if (uri.fsPath.endsWith(PROFILE_EXTENSION)) {
        await vscode.commands.executeCommand('vscode.openWith', uri, ProfileEditorProvider.VIEW_TYPE, { preview: false });
    } else {
        await vscode.commands.executeCommand('vscode.open', uri, { preview: false });
    }
    return uri;
}

export function registerProfiler(context: vscode.ExtensionContext, annotations: ProfileAnnotations): void {
    const run = async (getFrames: () => Promise<number | undefined>) => {
        try {
            const frames = await getFrames();
            return frames === undefined ? undefined : await profileSession(frames);
        } catch (error) {
            vscode.window.showErrorMessage(error.message);
            return undefined;
        }
    };
    context.subscriptions.push(
        annotations,
        vscode.commands.registerCommand('amiga-assembly.profile-frame', () => run(async () => 1)),
        vscode.commands.registerCommand('amiga-assembly.profile-frames', () => run(askFrames)),
        vscode.commands.registerCommand(ProfileAnnotations.CLEAR_COMMAND, () => annotations.clear()),
        vscode.languages.registerCodeLensProvider({ scheme: 'file' }, annotations),
        vscode.window.registerCustomEditorProvider(
            ProfileEditorProvider.VIEW_TYPE,
            new ProfileEditorProvider(context.extensionUri, annotations, context.globalState),
            { webviewOptions: { retainContextWhenHidden: true } }
        )
    );
}
