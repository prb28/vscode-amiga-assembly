import { expect } from 'chai';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { DebugProtocol } from '@vscode/debugprotocol';
import { ExecutorHelper } from '../execHelper';

// Opt in with WINUAE6_BIN=<path of WinUAE 6.1 or later>. It uses the AROS ROM built in WinUAE.
describe('WinUAE 6.1 integration', function () {
    this.timeout(120000);
    const binary = process.env.WINUAE6_BIN;
    let directory: string;
    let program: string;
    let source: string;
    let session: vscode.DebugSession | undefined;
    const disposables: vscode.Disposable[] = [];
    const events: DebugProtocol.Event[] = [];
    // Requests sent to the adapter, including the extension's own.
    const requests: DebugProtocol.Request[] = [];
    const breakpoints: vscode.Breakpoint[] = [];
    const terminated = new Set<string>();

    async function until<T>(read: () => T | undefined, description: string): Promise<T> {
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
            const value = read();
            if (value !== undefined) return value;
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        throw new Error(`Timed out waiting for ${description}: ${JSON.stringify(events)}`);
    }

    function stopped(after = 0): Promise<DebugProtocol.Event> {
        return until(() => events.slice(after).find(event => event.event === 'stopped'), 'a stopped event');
    }

    async function topFrame(): Promise<DebugProtocol.StackFrame> {
        const stack: DebugProtocol.StackTraceResponse['body'] = await session!.customRequest('stackTrace', { threadId: 1 });
        return stack.stackFrames[0];
    }

    before(async function () {
        if (!binary) this.skip();
        await vscode.extensions.getExtension('prb28.amiga-assembly')?.activate();
        directory = fs.mkdtempSync(path.join(os.tmpdir(), 'winuae6 debug '));
        const dh0 = path.join(directory, 'dh0');
        fs.mkdirSync(path.join(dh0, 's'), { recursive: true });
        fs.writeFileSync(path.join(dh0, 's', 'startup-sequence'), 'sys:program\n');
        program = path.join(dh0, 'program');
        source = path.join(directory, 'program.s');
        fs.writeFileSync(source, '    section code,code\nstart:\n    moveq #1,d0\n    addq.l #1,d0\n    addq.l #1,d0\nloop:\n    bra.s loop\n');
        const args = ['-Fhunkexe', '-linedebug', '-o', program, source];
        if (process.env.VASM) {
            execFileSync(process.env.VASM, args);
        } else {
            const vasm = ExecutorHelper.loadWasmTool(path.resolve(__dirname, '../../resources/wasm/vasmm68k_mot_wasm.js'));
            const { exitCode, stderr } = await vasm.run(args);
            expect(exitCode, stderr).to.equal(0);
        }
        disposables.push(
            vscode.debug.registerDebugAdapterTrackerFactory('amiga-assembly', {
                createDebugAdapterTracker(debugSession) {
                    if (debugSession.configuration.emulatorType !== 'winuae6') return undefined;
                    return {
                        onDidSendMessage(message: DebugProtocol.Event) {
                            if (message.type === 'event') events.push(message);
                        },
                        onWillReceiveMessage(message: DebugProtocol.Request) {
                            if (message.type === 'request') requests.push(message);
                        }
                    };
                }
            }),
            vscode.debug.onDidStartDebugSession(started => {
                if (started.configuration.emulatorType === 'winuae6') session = started;
            }),
            vscode.debug.onDidTerminateDebugSession(ended => terminated.add(ended.id))
        );
    });

    afterEach(async () => {
        if (session) {
            await vscode.debug.stopDebugging(session);
            session = undefined;
        }
        vscode.debug.removeBreakpoints(breakpoints.splice(0));
        events.length = 0;
        requests.length = 0;
    });

    after(() => {
        disposables.forEach(disposable => disposable.dispose());
        if (directory) fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    });

    it('launches through VS Code, binds source breakpoints, steps and reads memory', async () => {
        const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(vscode.Uri.file(source), new vscode.Position(3, 0)));
        breakpoints.push(breakpoint);
        vscode.debug.addBreakpoints([breakpoint]);
        expect(await vscode.debug.startDebugging(undefined, {
            type: 'amiga-assembly', request: 'launch', name: 'WinUAE 6.1 test', emulatorType: 'winuae6',
            program, emulatorBin: binary, stopOnEntry: true,
            emulatorArgs: ['-s', 'quickstart=a500,1', '-s', 'warp=true'],
            // Optional: the adapter started from the sources of uae-dap
            ...(process.env.UAE_DAP_PORT ? { debugServer: Number(process.env.UAE_DAP_PORT) } : {})
        })).to.equal(true);
        const entry = await stopped();
        expect(entry.body.reason).to.equal('entry');
        const first = await topFrame();
        expect(first.line).to.equal(3);
        // The DISASSEMBLED MEMORY view is filled from the PC of the stop.
        const view = await until(() => requests.find(request => request.command === 'disassemble'), 'the DISASSEMBLED MEMORY request');
        expect(view.arguments.memoryReference).to.equal(first.instructionPointerReference);

        let cursor = events.length;
        await session!.customRequest('continue', { threadId: 1 });
        expect((await stopped(cursor)).body.reason).to.equal('breakpoint');
        const frame = await topFrame();
        expect(frame.line).to.equal(4);
        const scopes: DebugProtocol.ScopesResponse['body'] = await session!.customRequest('scopes', { frameId: frame.id });
        const registers = scopes.scopes.find(scope => scope.name === 'Registers');
        const vars: DebugProtocol.VariablesResponse['body'] = await session!.customRequest('variables', { variablesReference: registers!.variablesReference });
        expect(vars.variables.some(variable => variable.name.toLowerCase() === 'd0')).to.equal(true);
        const memory: DebugProtocol.ReadMemoryResponse['body'] = await session!.customRequest('readMemory', { memoryReference: frame.instructionPointerReference, count: 2 });
        // addq.l #1,d0
        expect(Buffer.from(memory!.data!, 'base64').toString('hex')).to.equal('5280');

        cursor = events.length;
        await session!.customRequest('next', { threadId: 1 });
        await stopped(cursor);
        expect((await topFrame()).line).to.equal(5);

        const id = session!.id;
        await vscode.debug.stopDebugging(session);
        session = undefined;
        await until(() => terminated.has(id) ? true : undefined, 'the end of the session');
    });

    it('shows the line of a breakpoint added while the program runs', async () => {
        expect(await vscode.debug.startDebugging(undefined, {
            type: 'amiga-assembly', request: 'launch', name: 'WinUAE 6.1 test', emulatorType: 'winuae6',
            program, emulatorBin: binary, stopOnEntry: true,
            emulatorArgs: ['-s', 'quickstart=a500,1', '-s', 'warp=true']
        })).to.equal(true);
        await stopped();
        const focused = () => vscode.debug.activeStackItem instanceof vscode.DebugStackFrame ? true : undefined;
        await until(focused, 'the focus on the entry');
        // The command, not a request: VS Code has to know that the program runs
        await vscode.commands.executeCommand('workbench.action.debug.continue');
        await until(() => focused() ? undefined : true, 'the program to run');

        const cursor = events.length;
        const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(vscode.Uri.file(source), new vscode.Position(6, 0)));
        breakpoints.push(breakpoint);
        vscode.debug.addBreakpoints([breakpoint]);
        expect((await stopped(cursor)).body.reason).to.equal('breakpoint');
        await until(() => {
            const editor = vscode.window.activeTextEditor;
            return focused() && editor?.document.uri.fsPath.endsWith('program.s') && editor.selection.active.line === 6 ? true : undefined;
        }, 'the stopped line in the editor');
    });
});
