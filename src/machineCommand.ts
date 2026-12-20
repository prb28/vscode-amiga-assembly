import * as path from 'path';
import { applyEdits, FormattingOptions, modify, parse } from 'jsonc-parser';
import * as vscode from 'vscode';
import { AmigaBuildTaskProvider } from './customTaskProvider';
import { FileProxy } from './fsProxy';
import { DEFAULT_MODEL, MachineConfiguration, machineOverrides, vasmArgsFor68000 } from './machine';

export const CONFIGURE_MACHINE_COMMAND = 'amiga-assembly.configure-machine';

const FORMATTING: FormattingOptions = { insertSpaces: true, tabSize: 4, eol: '\n' };
const DEFAULT_PROGRAM = 'uae/dh0/myprogram';

type JsonObject = Record<string, unknown>;

/** Elements of an array of a JSON file that are objects, with their index */
function objects(root: unknown, key: string): [number, JsonObject][] {
    const array = (root as JsonObject | undefined)?.[key];
    return Array.isArray(array)
        ? array.map((v, i): [number, JsonObject] => [i, v]).filter(([, v]) => v && typeof v === 'object')
        : [];
}

function formattingOf(text: string): FormattingOptions {
    return { ...FORMATTING, insertSpaces: !/^\t/m.test(text), eol: text.includes('\r\n') ? '\r\n' : '\n' };
}

/**
 * Position of a new property: after "emulatorType", and never last, as a trailing comma, accepted
 * by VS Code, would then be doubled
 */
function getInsertionIndex(properties: string[]): number {
    const index = properties.indexOf('emulatorType') + 1;
    return index > 0 && index < properties.length ? index : 1;
}

function isLaunch(config: JsonObject): boolean {
    return config.type === 'amiga-assembly' && config.request === 'launch';
}

/** Machine of the first launch configuration that has one */
export function currentMachine(launchText: string): MachineConfiguration | undefined {
    const found = objects(parse(launchText), 'configurations').find(([, c]) => isLaunch(c) && c.machine);
    return found?.[1].machine as MachineConfiguration | undefined;
}

/**
 * Sets the machine of all the launch configurations, and adds one when there is none. The comments are kept.
 * @param program path of the program in the workspace, for a new configuration
 * @returns the new text, and the names of the configurations whose emulator options still choose another machine
 */
export function setLaunchMachine(text: string, machine: MachineConfiguration, program = DEFAULT_PROGRAM): { text: string; overridden: string[] } {
    let result = text.trim() ? text : '{\n    "version": "0.2.0",\n    "configurations": []\n}\n';
    const formattingOptions = formattingOf(result);
    const configurations = objects(parse(result), 'configurations').filter(([, c]) => isLaunch(c));
    if (configurations.length === 0) {
        const config = {
            type: 'amiga-assembly',
            request: 'launch',
            name: 'Amiga 500 Debug',
            stopOnEntry: true,
            program: '${workspaceFolder}/' + program,
            machine,
            preLaunchTask: AmigaBuildTaskProvider.AMIGA_BUILD_PRELAUNCH_TASK_NAME
        };
        const isArray = Array.isArray((parse(result) as JsonObject | undefined)?.configurations);
        const edits = isArray
            ? modify(result, ['configurations', 0], config, { formattingOptions, isArrayInsertion: true })
            : modify(result, ['configurations'], [config], { formattingOptions });
        return { text: applyEdits(result, edits), overridden: [] };
    }
    for (const [index] of configurations) {
        result = applyEdits(result, modify(result, ['configurations', index, 'machine'], machine, { formattingOptions, getInsertionIndex }));
    }
    const overridden = configurations
        .filter(([, c]) => machineOverrides(c as unknown as vscode.DebugConfiguration).length > 0)
        .map(([, c]) => String(c.name));
    return { text: result, overridden };
}

/**
 * Makes the build tasks assemble for a 68000. The comments are kept.
 * @returns the new text, or undefined when there is nothing to change
 */
export function setTasksCpu(text: string): string | undefined {
    let result = text;
    const formattingOptions = formattingOf(text);
    for (const [index, task] of objects(parse(text), 'tasks')) {
        const vasm = task.vasm as JsonObject | undefined;
        const args = task.type === AmigaBuildTaskProvider.AMIGA_BUILD_SCRIPT_TYPE ? vasmArgsFor68000(vasm?.args) : undefined;
        if (args) {
            result = applyEdits(result, modify(result, ['tasks', index, 'vasm', 'args'], args, { formattingOptions }));
        }
    }
    return result === text ? undefined : result;
}

/** Path in the workspace of the program made by the build tasks */
export function programOfTasks(text: string): string | undefined {
    for (const [, task] of objects(parse(text), 'tasks')) {
        const name = (task.vlink as JsonObject | undefined)?.exefilename;
        if (task.type === AmigaBuildTaskProvider.AMIGA_BUILD_SCRIPT_TYPE && typeof name === 'string' && !name.includes('${')) {
            // It is relative to the build directory
            const program = path.posix.join('build', name.replace(/\\/g, '/'));
            return program.startsWith('..') || path.isAbsolute(name) ? undefined : program;
        }
    }
    return undefined;
}

interface MachineItem extends vscode.QuickPickItem {
    slowRam: '0' | '512K';
}

async function pickMachine(current?: MachineConfiguration): Promise<MachineConfiguration | undefined> {
    const mark = (slowRam: string) => current && (current.slowRam ?? '512K') === slowRam ? '(current)' : undefined;
    const memory = await vscode.window.showQuickPick<MachineItem>([
        {
            label: 'Amiga 500, 1 MB', slowRam: '512K', description: mark('512K'),
            detail: '512 KB of chip RAM and the 512 KB trapdoor expansion: the most common Amiga 500. Recommended.'
        },
        {
            label: 'Amiga 500, 512 KB', slowRam: '0', description: mark('0'),
            detail: 'Only 512 KB of chip RAM, shared by the CPU and the custom chips: as sold in 1987.'
        }
    ], { title: 'Amiga machine (1/2): memory', placeHolder: '68000 at 7 MHz, original chipset (OCS), PAL' });
    if (!memory) {
        return undefined;
    }
    const machine: MachineConfiguration = { model: DEFAULT_MODEL, slowRam: memory.slowRam };
    const keep = current?.kickstart ? [{ label: 'Keep the current Kickstart', detail: current.kickstart, choice: 'keep' }] : [];
    const rom = await vscode.window.showQuickPick([
        ...keep,
        {
            label: 'Default ROM of the emulator', choice: 'default',
            detail: 'Nothing to install: AROS, a free replacement, enough for most programs that use the hardware. The official WinUAE can use a Kickstart it already knows.'
        },
        {
            label: 'Kickstart ROM file...', choice: 'file',
            detail: 'The original system of the Amiga 500 is Kickstart 1.3. It is under copyright: you need your own copy.'
        }
    ], { title: 'Amiga machine (2/2): system ROM', placeHolder: 'ROM the Amiga starts with' });
    if (!rom) {
        return undefined;
    }
    if (rom.choice === 'keep') {
        machine.kickstart = current?.kickstart;
    } else if (rom.choice === 'file') {
        const files = await vscode.window.showOpenDialog({
            title: 'Kickstart ROM', canSelectMany: false, filters: { 'Kickstart ROM': ['rom', 'bin'], 'All files': ['*'] }
        });
        if (!files?.length) {
            return undefined;
        }
        machine.kickstart = files[0].fsPath.replace(/\\/g, '/');
    }
    return machine;
}

async function pickFolder(): Promise<vscode.WorkspaceFolder | undefined> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    return folders.length > 1 ? vscode.window.showWorkspaceFolderPick() : folders[0];
}

/** Text of a file of the workspace, with the changes not saved in an editor; empty if the file does not exist */
async function readText(uri: vscode.Uri): Promise<string> {
    return (await new FileProxy(uri).exists()) ? (await vscode.workspace.openTextDocument(uri)).getText() : '';
}

/** Replaces the text of a file. It can be undone in its editor when it existed. */
async function writeText(uri: vscode.Uri, text: string): Promise<void> {
    const file = new FileProxy(uri);
    if (!(await file.exists())) {
        await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, '..'));
        await file.writeFile(Buffer.from(text));
        return;
    }
    const document = await vscode.workspace.openTextDocument(uri);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(uri, new vscode.Range(0, 0, document.lineCount, 0), text);
    if (!(await vscode.workspace.applyEdit(edit)) || !(await document.save())) {
        throw new Error(`${path.basename(uri.fsPath)} could not be saved.`);
    }
}

/**
 * Command "Configure the Amiga machine": asks for the machine, and writes it in launch.json,
 * with the matching CPU in tasks.json
 * @param root directory of the project, asked when the workspace has several
 */
export async function configureMachine(root?: vscode.Uri): Promise<void> {
    const folder = root ?? (await pickFolder())?.uri;
    if (!folder) {
        vscode.window.showErrorMessage('Open the folder of your project first, or run "Amiga Assembly: Create example workspace".');
        return;
    }
    const launchUri = vscode.Uri.joinPath(folder, '.vscode', 'launch.json');
    const tasksUri = vscode.Uri.joinPath(folder, '.vscode', 'tasks.json');
    const launchText = await readText(launchUri);
    const machine = await pickMachine(currentMachine(launchText));
    if (!machine) {
        return;
    }
    const tasksText = await readText(tasksUri);
    const launch = setLaunchMachine(launchText, machine, programOfTasks(tasksText));
    await writeText(launchUri, launch.text);

    const newTasksText = setTasksCpu(tasksText);
    if (newTasksText) {
        const change = 'Use -m68000';
        const answer = await vscode.window.showWarningMessage(
            'Your build (tasks.json) is for a more recent CPU than the 68000 of the Amiga 500: the program can crash.', change, 'Keep'
        );
        if (answer === change) {
            await writeText(tasksUri, newTasksText);
        }
    }
    if (launch.overridden.length > 0) {
        vscode.window.showWarningMessage(
            `The emulator options of ${launch.overridden.map((n) => `"${n}"`).join(', ')} also choose a machine, and have priority: ` +
            'remove them from launch.json to use the new one.'
        );
    }
    const open = 'Open launch.json';
    const memory = machine.slowRam === '0' ? '512 KB' : '1 MB';
    const answer = await vscode.window.showInformationMessage(
        `The program now runs on an Amiga 500 with ${memory} and ${machine.kickstart ? path.basename(machine.kickstart) : 'the default ROM of the emulator'}. Press F5 to start it.`, open
    );
    if (answer === open) {
        await vscode.window.showTextDocument(launchUri);
    }
}
