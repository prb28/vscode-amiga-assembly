import * as crypto from 'crypto';
import * as path from 'path';
import { applyEdits, FormattingOptions, modify, parse, ParseError, printParseErrorCode } from 'jsonc-parser';
import * as vscode from 'vscode';
import { AmigaBuildTaskProvider } from './customTaskProvider';
import { FileProxy } from './fsProxy';
import {
    compactMachine, DEFAULT_MODEL, FAST_RAMS, MachineConfiguration, machineOverrides, MODELS, resolveMachine, SLOW_RAMS,
    vasmArgsFor, vasmCpuOf
} from './machine';

export const CONFIGURE_MACHINE_COMMAND = 'amiga-assembly.configure-machine';

const FORMATTING: FormattingOptions = { insertSpaces: true, tabSize: 4, eol: '\n' };
const LAUNCH_FILE = 'launch.json';
const TASKS_FILE = 'tasks.json';
const DEFAULT_PROGRAM = 'uae/dh0/myprogram';

type JsonObject = Record<string, unknown>;

/** Elements of an array of a JSON file that are objects, with their index */
function objects(root: unknown, key: string): [number, JsonObject][] {
    const array = (root as JsonObject | undefined)?.[key];
    return Array.isArray(array)
        ? array.map((v, i): [number, JsonObject] => [i, v]).filter(([, v]) => v && typeof v === 'object')
        : [];
}

/**
 * Checks a JSON file before it is changed: an edit of a file with a syntax error could damage it
 * @throws an error for the user
 */
function checkJson(text: string, name: string): void {
    if (!text.trim()) {
        return;
    }
    const errors: ParseError[] = [];
    const root = parse(text, errors, { allowTrailingComma: true });
    if (errors.length) {
        const line = text.slice(0, errors[0].offset).split('\n').length;
        throw new Error(`${name} has a syntax error, line ${line} (${printParseErrorCode(errors[0].error)}). Fix it first: nothing was changed.`);
    }
    const list = name === LAUNCH_FILE ? 'configurations' : 'tasks';
    if (typeof root !== 'object' || root === null || Array.isArray(root) || (root[list] !== undefined && !Array.isArray(root[list]))) {
        throw new Error(`${name} must be an object with a list of "${list}". Fix it first: nothing was changed.`);
    }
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
 * Sets the machine of launch configurations, and adds one when there is none. The comments are kept.
 * @param program path of the program in the workspace, for a new configuration
 * @param names names of the configurations to change, all of them by default
 * @returns the new text, and the names of the configurations whose emulator options still choose another machine
 */
export function setLaunchMachine(text: string, machine: MachineConfiguration, program = DEFAULT_PROGRAM, names?: string[]): { text: string; overridden: string[] } {
    checkJson(text, LAUNCH_FILE);
    let result = text.trim() ? text : '{\n    "version": "0.2.0",\n    "configurations": []\n}\n';
    const formattingOptions = formattingOf(result);
    const all = objects(parse(result), 'configurations').filter(([, c]) => isLaunch(c));
    const configurations = all.filter(([, c]) => !names || names.includes(String(c.name)));
    if (all.length > 0 && configurations.length === 0) {
        throw new Error('Choose at least one launch configuration.');
    }
    if (all.length === 0) {
        const config = {
            type: 'amiga-assembly',
            request: 'launch',
            name: `${MODELS[machine.model as keyof typeof MODELS]?.name ?? 'Amiga'} Debug`,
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

/** The tasks of the extension that assemble, with their index */
function vasmTasks(text: string): [number, JsonObject][] {
    return buildTasks(text).filter(([, task]) => task.vasm && typeof task.vasm === 'object');
}

/** The tasks of the extension, with their index */
function buildTasks(text: string): [number, JsonObject][] {
    return objects(parse(text), 'tasks').filter(([, task]) => task.type === AmigaBuildTaskProvider.AMIGA_BUILD_SCRIPT_TYPE);
}

/**
 * Makes the build tasks assemble for the CPU and FPU of a machine. The comments are kept.
 * @returns the new text, or undefined when there is nothing to change
 */
export function setTasksCpu(text: string, machine: MachineConfiguration): string | undefined {
    const resolved = resolveMachine({ ...machine, kickstart: undefined });
    checkJson(text, TASKS_FILE);
    let result = text;
    const formattingOptions = formattingOf(text);
    for (const [index, task] of vasmTasks(text)) {
        const args = vasmArgsFor((task.vasm as JsonObject).args ?? [], resolved);
        if (args) {
            result = applyEdits(result, modify(result, ['tasks', index, 'vasm', 'args'], args, { formattingOptions }));
        }
    }
    return result === text ? undefined : result;
}

/** CPU options of vasm in the first task that assembles */
export function buildCpuOfTasks(text: string): { cpu: string; options: string } | undefined {
    const task = vasmTasks(text)[0]?.[1];
    if (!task) {
        return undefined;
    }
    const args = (task.vasm as JsonObject).args;
    const options = Array.isArray(args) ? args.filter((a) => typeof a === 'string' && /^-m(68\w+|cpu32|cf\w+|ac68080)$/.test(a)) : [];
    return { cpu: vasmCpuOf(args), options: options.join(' ') };
}

/** Do the build tasks assemble for the CPU and FPU of this machine? */
export function isBuiltFor(text: string, machine: MachineConfiguration): boolean {
    try {
        return setTasksCpu(text, machine) === undefined;
    } catch {
        return false; // a file that is not valid
    }
}

/** Path in the workspace of the program made by the build tasks */
export function programOfTasks(text: string): string | undefined {
    for (const [, task] of buildTasks(text)) {
        const name = (task.vlink as JsonObject | undefined)?.exefilename;
        if (typeof name === 'string' && !name.includes('${')) {
            // It is relative to the build directory
            const program = path.posix.join('build', name.replace(/\\/g, '/'));
            return program.startsWith('..') || path.isAbsolute(name) ? undefined : program;
        }
    }
    return undefined;
}

/** Properties of a machine that is valid, the same for two equal machines */
function machineKey(machine: unknown): string {
    try {
        const { kickstart, ...hardware } = machine as MachineConfiguration;
        return JSON.stringify([resolveMachine(hardware), kickstart || undefined]);
    } catch {
        return JSON.stringify(machine);
    }
}

/** A launch configuration, as the view shows it */
export interface LaunchEmulator {
    name: string;
    type: string;
    /** Its emulator options that choose another machine */
    overrides: string[];
    /** Name of the model of its machine */
    model?: string;
    /** Checked in the view: it has the machine shown first, or no configuration of the project has a machine */
    selected: boolean;
}

/** The launch configurations of a project */
export function launchEmulators(launchText: string): LaunchEmulator[] {
    const current = currentMachine(launchText);
    const key = current && machineKey(current);
    const modelOf = (machine: unknown) =>
        machine ? MODELS[((machine as MachineConfiguration).model ?? DEFAULT_MODEL) as keyof typeof MODELS]?.name : undefined;
    return objects(parse(launchText), 'configurations')
        .filter(([, c]) => isLaunch(c))
        .map(([, c]) => ({
            name: String(c.name),
            type: String(c.emulatorType ?? (process.platform === 'win32' ? 'winuae' : 'fs-uae')),
            overrides: machineOverrides(c as unknown as vscode.DebugConfiguration),
            model: modelOf(c.machine),
            selected: !key || (!!c.machine && machineKey(c.machine) === key)
        }));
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

function projectFiles(folder: vscode.Uri): { launch: vscode.Uri; tasks: vscode.Uri } {
    return { launch: vscode.Uri.joinPath(folder, '.vscode', LAUNCH_FILE), tasks: vscode.Uri.joinPath(folder, '.vscode', TASKS_FILE) };
}

/**
 * Writes a machine in the launch configurations of a project, and its CPU in the build tasks
 * @param setBuildCpu the build tasks assemble for its CPU and FPU
 * @param names names of the launch configurations to change, all of them by default
 * @returns the message to show
 * @throws an error when the machine is not possible, or a file is not valid: no file is changed
 */
export async function applyToProject(folder: vscode.Uri, machine: MachineConfiguration, setBuildCpu: boolean, names?: string[]): Promise<string> {
    const compact = compactMachine(machine);
    const files = projectFiles(folder);
    const tasksText = await readText(files.tasks);
    const launch = setLaunchMachine(await readText(files.launch), compact, programOfTasks(tasksText), names);
    const newTasksText = setBuildCpu ? setTasksCpu(tasksText, compact) : undefined;
    await writeText(files.launch, launch.text);
    if (newTasksText) {
        await writeText(files.tasks, newTasksText);
    }
    const name = MODELS[compact.model as keyof typeof MODELS].name;
    const overridden = launch.overridden.length
        ? ` The emulator options of ${launch.overridden.map((n) => `"${n}"`).join(', ')} still choose another machine.`
        : '';
    return `Saved: the program runs on this ${name}${newTasksText ? ', and is assembled for its CPU' : ''}. Press F5 to start it.${overridden}`;
}

/** View "Amiga machine": one for each project folder */
export class MachinePanel {
    private static readonly panels = new Map<string, MachinePanel>();
    private readonly disposables: vscode.Disposable[] = [];

    static show(extensionUri: vscode.Uri, folder: vscode.WorkspaceFolder | vscode.Uri): MachinePanel {
        const uri = folder instanceof vscode.Uri ? folder : folder.uri;
        const existing = MachinePanel.panels.get(uri.toString());
        if (existing) {
            existing.panel.reveal();
            return existing;
        }
        const panel = vscode.window.createWebviewPanel('amiga-assembly.machine', 'Amiga machine', vscode.ViewColumn.Active, {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'webviews', 'machine')]
        });
        const view = new MachinePanel(panel, extensionUri, uri, folder instanceof vscode.Uri ? path.basename(uri.fsPath) : folder.name);
        MachinePanel.panels.set(uri.toString(), view);
        return view;
    }

    private constructor(readonly panel: vscode.WebviewPanel, private readonly extensionUri: vscode.Uri,
        private readonly folder: vscode.Uri, private readonly folderName: string) {
        panel.iconPath = vscode.Uri.joinPath(extensionUri, 'images', 'icon.png');
        this.disposables.push(
            panel.onDidDispose(() => this.dispose()),
            panel.webview.onDidReceiveMessage((message) => this.onMessage(message).catch((error) =>
                panel.webview.postMessage({ type: 'applied', error: true, text: error.message })))
        );
        this.loadHtml().catch((error) => vscode.window.showErrorMessage(error.message));
    }

    private async loadHtml(): Promise<void> {
        const webview = this.panel.webview;
        const root = vscode.Uri.joinPath(this.extensionUri, 'webviews', 'machine');
        const html = Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, 'index.html'))).toString('utf8');
        const values: Record<string, string> = {
            cspSource: webview.cspSource,
            nonce: crypto.randomBytes(16).toString('base64'),
            style: webview.asWebviewUri(vscode.Uri.joinPath(root, 'style.css')).toString(),
            images: webview.asWebviewUri(vscode.Uri.joinPath(root, 'images.js')).toString(),
            main: webview.asWebviewUri(vscode.Uri.joinPath(root, 'main.js')).toString()
        };
        webview.html = html.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? '');
    }

    /** Sends the models, and the machine and build of the project */
    private async sendState(keepState: boolean): Promise<void> {
        const files = projectFiles(this.folder);
        const launchText = await readText(files.launch);
        const tasksText = await readText(files.tasks);
        const current = currentMachine(launchText);
        let machine: MachineConfiguration = { model: DEFAULT_MODEL };
        let error: string | undefined;
        try {
            checkJson(launchText, LAUNCH_FILE);
            checkJson(tasksText, TASKS_FILE);
        } catch (e) {
            error = e.message;
        }
        if (current && !error) {
            try {
                const { kickstart, ...hardware } = current;
                machine = { ...resolveMachine(hardware), kickstart };
            } catch (e) {
                error = `The machine of launch.json is not valid: ${e.message} The view shows the standard Amiga 500.`;
            }
        }
        await this.panel.webview.postMessage({
            type: 'init', keepState, folder: this.folderName, models: MODELS, fastRams: FAST_RAMS, slowRams: SLOW_RAMS,
            machine, error, build: buildCpuOfTasks(tasksText), emulators: launchEmulators(launchText),
            // Proposed the first time, then as the project is
            setBuildCpu: !current || isBuiltFor(tasksText, machine)
        });
    }

    private async onMessage(message: { type: string; machine?: MachineConfiguration; setBuildCpu?: boolean; names?: string[] }): Promise<void> {
        switch (message.type) {
            case 'ready':
                await this.sendState(false);
                break;
            case 'pickKickstart': {
                const files = await vscode.window.showOpenDialog({
                    title: 'Kickstart ROM', canSelectMany: false, filters: { 'Kickstart ROM': ['rom', 'bin'], 'All files': ['*'] }
                });
                await this.panel.webview.postMessage({ type: 'kickstart', path: files?.[0]?.fsPath.replace(/\\/g, '/') });
                break;
            }
            case 'apply': {
                const text = await applyToProject(this.folder, message.machine ?? {}, !!message.setBuildCpu, message.names);
                await this.sendState(true);
                await this.panel.webview.postMessage({ type: 'applied', text });
                break;
            }
            case 'openLaunch': {
                const uri = projectFiles(this.folder).launch;
                if (await new FileProxy(uri).exists()) {
                    await vscode.window.showTextDocument(uri, { viewColumn: vscode.ViewColumn.Beside });
                } else {
                    await this.panel.webview.postMessage({ type: 'applied', text: 'There is no launch.json yet: Save creates it.' });
                }
                break;
            }
        }
    }

    private dispose(): void {
        MachinePanel.panels.delete(this.folder.toString());
        this.disposables.forEach((d) => d.dispose());
    }
}

/**
 * Command "Configure the Amiga machine": opens the view of the machine of a project
 * @param root directory of the project, asked when the workspace has several
 */
export async function configureMachine(extensionUri: vscode.Uri, root?: vscode.Uri): Promise<MachinePanel | undefined> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const folder = root ?? (folders.length > 1 ? await vscode.window.showWorkspaceFolderPick() : folders[0]);
    if (!folder) {
        if (!root && folders.length === 0) {
            vscode.window.showErrorMessage('Open the folder of your project first, or run "Amiga Assembly: Create example workspace".');
        }
        return undefined;
    }
    return MachinePanel.show(extensionUri, folder);
}
