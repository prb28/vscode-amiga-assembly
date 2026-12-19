import { randomBytes } from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';
import { ProfileAnnotations } from './profileAnnotations';
import { listProfiles, PROFILE_EXTENSION, readSummary } from './profileStore';
import { compareProfiles } from './profileSummary';

class ProfileDocument implements vscode.CustomDocument {
    constructor(readonly uri: vscode.Uri) {}
    dispose(): void {
        // The content is loaded by the webview
    }
}

/** Areas of the viewer collapsed by the user */
const COLLAPSED_KEY = 'profiler.collapsed';

/** Editor of the .amigaprofile files */
export class ProfileEditorProvider implements vscode.CustomReadonlyEditorProvider<ProfileDocument> {
    static readonly VIEW_TYPE = 'amiga-assembly.profile';

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly annotations: ProfileAnnotations,
        private readonly state: vscode.Memento
    ) {}

    openCustomDocument(uri: vscode.Uri): ProfileDocument {
        return new ProfileDocument(uri);
    }

    resolveCustomEditor(document: ProfileDocument, panel: vscode.WebviewPanel): void {
        const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
        const { webview } = panel;
        webview.options = {
            enableScripts: true,
            localResourceRoots: [dist, vscode.Uri.joinPath(document.uri, '..')],
        };
        webview.html = profilePage(
            webview.cspSource,
            webview.asWebviewUri(vscode.Uri.joinPath(dist, 'profilerViewer.js')).toString(),
            webview.asWebviewUri(document.uri).toString(),
            this.state.get<string[]>(COLLAPSED_KEY, [])
        );
        webview.onDidReceiveMessage(async (message) => {
            switch (message.type) {
                case 'openDocument':
                    await openSource(message, panel.viewColumn);
                    break;
                case 'setCosts':
                    this.annotations.set(message.lines, message.routines);
                    break;
                case 'setCollapsed':
                    await this.state.update(COLLAPSED_KEY, message.collapsed);
                    break;
                case 'compare':
                    await compareWithAnother(document.uri, webview);
                    break;
                case 'error':
                    vscode.window.showErrorMessage(message.text);
                    break;
            }
        });
    }
}

/** Asks for an older profile, and sends the differences to the viewer */
export async function compareWithAnother(
    uri: vscode.Uri,
    webview: Pick<vscode.Webview, 'postMessage'>,
    pick = pickProfile
): Promise<void> {
    const older = await pick(uri);
    if (!older) {
        return;
    }
    try {
        const [before, after] = await Promise.all([readSummary(older.file), readSummary(uri.fsPath)]);
        await webview.postMessage({ type: 'comparison', name: older.name, comparison: compareProfiles(before, after) });
    } catch (error) {
        vscode.window.showErrorMessage(error.message);
    }
}

async function pickProfile(current: vscode.Uri): Promise<{ file: string; name: string } | undefined> {
    const profiles = (await listProfiles()).filter(({ file }) => path.relative(file, current.fsPath) !== '');
    const browse = { label: '$(folder-opened) Browse...', description: '', file: '' };
    const items = profiles.map(({ file, program, date }) => ({
        label: date.toLocaleString(),
        description: program,
        file,
    }));
    const picked = await vscode.window.showQuickPick([...items, browse], {
        title: 'Compare with an older profile',
        placeHolder: 'Profile made before the changes',
        matchOnDescription: true,
    });
    if (!picked) {
        return undefined;
    }
    if (picked !== browse) {
        return { file: picked.file, name: [picked.description, picked.label].filter(Boolean).join(', ') };
    }
    const selected = await vscode.window.showOpenDialog({
        filters: { 'Amiga profile': [PROFILE_EXTENSION.slice(1)] },
    });
    return selected?.length ? { file: selected[0].fsPath, name: path.basename(selected[0].fsPath) } : undefined;
}

export function profilePage(
    cspSource: string,
    scriptUri: string,
    profileUri: string,
    collapsed: string[] = []
): string {
    const nonce = randomBytes(16).toString('hex');
    const policy = [
        "default-src 'none'",
        `connect-src ${cspSource}`,
        `img-src ${cspSource} data: blob:`,
        `script-src ${cspSource} 'nonce-${nonce}'`,
        `style-src ${cspSource} 'unsafe-inline'`,
        `font-src ${cspSource} data:`,
    ].join('; ');
    const literal = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="${policy}">
    <title>Amiga profile</title>
</head>
<body>
    <script nonce="${nonce}">let PROFILES = []; let MODELS = []; const PROFILE_URL = ${literal(profileUri)}; const COLLAPSED = ${literal(collapsed)};</script>
    <script src="${scriptUri}"></script>
</body>
</html>`;
}

interface OpenSourceMessage {
    /** Sent by the flame graph and the table */
    location?: { lineNumber: number; source: { path?: string } };
    /** Sent by the disassembly */
    file?: string;
    line?: number;
    toSide?: boolean;
}

async function openSource(message: OpenSourceMessage, viewColumn = vscode.ViewColumn.One): Promise<void> {
    const file = message.location?.source.path ?? message.file;
    const line = Math.max(0, (message.location?.lineNumber ?? message.line ?? 1) - 1);
    if (!file) {
        return;
    }
    try {
        await vscode.window.showTextDocument(vscode.Uri.file(path.normalize(file)), {
            viewColumn: message.toSide ? viewColumn + 1 : viewColumn,
            selection: new vscode.Range(line, 0, line, 0),
        });
    } catch (error) {
        vscode.window.showErrorMessage(`Cannot open '${file}': ${error.message}`);
    }
}
