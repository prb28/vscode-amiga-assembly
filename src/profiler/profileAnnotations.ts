import * as path from 'path';
import * as vscode from 'vscode';
import { LineCost } from './profileBuilder';

/** Cost of a routine, in percents of the frame */
export interface RoutineCost {
    file: string;
    /** 1-based */
    line: number;
    self: number;
    blitterWait?: number;
    total: number;
}

export interface LineCostShare extends LineCost {
    /** In percents of the frame */
    share: number;
}

const percents = (value: number) => `${value.toFixed(2)}%`;

/** A shorter wait is not worth a mention, in percents of the frame */
const MIN_WAIT = 0.05;

export function lineCostText({ share, cycles, hits, wait, waitCycles = 0 }: LineCostShare): string {
    const cost = `${percents(share)} | ${cycles} cycles | ${hits}x`;
    if (!wait || waitCycles * 2 < cycles) {
        return cost;
    }
    return `${cost} | ${wait === 'blitter' ? 'waiting for the blitter' : 'idle'}`;
}

export function routineCostText({ self, blitterWait = 0, total }: RoutineCost): string {
    const wait = blitterWait >= MIN_WAIT ? `, ${percents(blitterWait)} waiting for the blitter` : '';
    return `${percents(self)} self${wait}, ${percents(total)} total`;
}

function fileKey(file: string): string {
    const normalized = path.normalize(file);
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/**
 * Shows the costs of the last profile in the source files: at the end of the lines, and above the routines
 */
export class ProfileAnnotations implements vscode.CodeLensProvider, vscode.Disposable {
    static readonly CLEAR_COMMAND = 'amiga-assembly.clear-profile-annotations';
    private lines = new Map<string, LineCostShare[]>();
    private routines = new Map<string, RoutineCost[]>();
    private readonly lensesChanged = new vscode.EventEmitter<void>();
    readonly onDidChangeCodeLenses = this.lensesChanged.event;
    private readonly decorationType = vscode.window.createTextEditorDecorationType({
        after: { margin: '0 0 0 3em', color: new vscode.ThemeColor('editorCodeLens.foreground') },
    });
    private readonly disposables: vscode.Disposable[] = [
        this.lensesChanged,
        this.decorationType,
        vscode.window.onDidChangeVisibleTextEditors(() => this.decorate()),
        // The costs are those of the program that was run: a modified line is not the one that was measured
        vscode.workspace.onDidChangeTextDocument((e) => {
            if (e.contentChanges.length && this.lines.has(fileKey(e.document.uri.fsPath))) {
                this.clear();
            }
        }),
    ];

    set(lines: LineCostShare[], routines: RoutineCost[]): void {
        const group = <T extends { file: string }>(costs: T[]) => {
            const groups = new Map<string, T[]>();
            for (const cost of costs) {
                const key = fileKey(cost.file);
                groups.set(key, [...(groups.get(key) ?? []), cost]);
            }
            return groups;
        };
        this.lines = group(lines);
        this.routines = group(routines);
        this.refresh();
    }

    clear(): void {
        this.set([], []);
    }

    provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
        const costs = this.routines.get(fileKey(document.uri.fsPath)) ?? [];
        return costs
            .filter(({ line }) => line > 0 && line <= document.lineCount)
            .map((cost) => {
                return new vscode.CodeLens(new vscode.Range(cost.line - 1, 0, cost.line - 1, 0), {
                    title: `${routineCostText(cost)} (clear)`,
                    command: ProfileAnnotations.CLEAR_COMMAND,
                });
            });
    }

    dispose(): void {
        this.disposables.forEach((d) => d.dispose());
    }

    private refresh(): void {
        this.decorate();
        this.lensesChanged.fire();
    }

    private decorate(): void {
        for (const editor of vscode.window.visibleTextEditors) {
            const costs = this.lines.get(fileKey(editor.document.uri.fsPath)) ?? [];
            editor.setDecorations(
                this.decorationType,
                costs
                    .filter(({ line }) => line > 0 && line <= editor.document.lineCount)
                    .map((cost) => ({
                        range: editor.document.lineAt(cost.line - 1).range,
                        renderOptions: { after: { contentText: lineCostText(cost) } },
                    }))
            );
        }
    }
}
