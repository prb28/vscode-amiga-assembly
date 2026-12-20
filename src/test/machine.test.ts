import { expect } from 'chai';
import { parse, ParseError } from 'jsonc-parser';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { AmigaAssemblyConfigurationProvider } from '../extension';
import * as temp from './temp';
import { applyMachine, MachineConfiguration, machineOverrides, vasmArgsFor68000 } from '../machine';
import { configureMachine, currentMachine, programOfTasks, setLaunchMachine, setTasksCpu } from '../machineCommand';

const EXAMPLE = path.join(__dirname, '..', '..', 'resources', 'examples', 'vscode-amiga-wks-example', '.vscode');
const ROM = __filename; // any existing file

describe('Machine of a launch configuration', () => {
    const config = (emulatorType: string | undefined, extra = {}): vscode.DebugConfiguration => ({
        type: 'amiga-assembly', request: 'launch', name: 'Debug', emulatorType, program: '/project/myprogram',
        machine: { model: 'A500', slowRam: '512K' }, ...extra
    });
    const args = (emulatorType: string | undefined, machine: unknown, emulatorArgs?: string[]) =>
        applyMachine(config(emulatorType, { machine, emulatorArgs })).emulatorArgs;

    it('leaves a configuration without machine, or which attaches, untouched', () => {
        for (const original of [config('winuae', { machine: undefined }), config('winuae', { request: 'attach' })]) {
            expect(applyMachine(original)).to.equal(original);
        }
    });

    for (const emulatorType of ['winuae', 'winuae6']) {
        it(`chooses an OCS A500 with ${emulatorType}`, () => {
            expect(args(emulatorType, {})).to.deep.equal(['-s', 'quickstart=a500,0']);
            expect(args(emulatorType, { slowRam: '0' })).to.deep.equal(['-s', 'quickstart=a500,3']);
            expect(args(emulatorType, { kickstart: ROM })).to.deep.equal(['-s', 'quickstart=a500,0', '-s', `kickstart_rom_file=${ROM}`]);
        });
    }

    it('chooses an OCS A500 with FS-UAE', () => {
        expect(args('fs-uae', {})).to.deep.equal(['--amiga_model=A500']);
        expect(args('fs-uae', { slowRam: '0', kickstart: ROM })).to.deep.equal(['--amiga_model=A500/512K', `--kickstart_file=${ROM}`]);
    });

    it('uses the default emulator of the platform when the configuration has none', () => {
        expect(args(undefined, {})).to.deep.equal(process.platform === 'win32' ? ['-s', 'quickstart=a500,0'] : ['--amiga_model=A500']);
    });

    it('gives priority to the options of the emulator', () => {
        // The last option wins with WinUAE
        expect(args('winuae', {}, ['-s', 'quickstart=a1200,0'])).to.deep.equal(['-s', 'quickstart=a500,0', '-s', 'quickstart=a1200,0']);
        expect(args('fs-uae', { kickstart: ROM }, ['--amiga_model=A1200', '--automatic_input_grab=0']))
            .to.deep.equal([`--kickstart_file=${ROM}`, '--amiga_model=A1200', '--automatic_input_grab=0']);
        expect(applyMachine(config('copperline', { copperlineOptions: { slow: '0', factory: true } })).copperlineOptions)
            .to.deep.equal({ model: 'A500OCS', chip: '512K', slow: '0', factory: true });
    });

    it('is applied by the provider, without changing the configuration', () => {
        const original = config('copperline', { machine: { slowRam: '0', kickstart: ROM } });
        const resolved = new AmigaAssemblyConfigurationProvider()
            .resolveDebugConfigurationWithSubstitutedVariables(undefined, original) as vscode.DebugConfiguration;
        expect(resolved).to.include({ model: 'A500OCS', chip: '512K', slow: '0', rom: ROM });
        expect(resolved).not.to.have.property('machine');
        expect(original.machine).to.deep.equal({ slowRam: '0', kickstart: ROM });
    });

    it('explains what is wrong', () => {
        expect(() => args('winuae', { model: 'A1200' })).to.throw("'A1200' is not supported");
        expect(() => args('winuae', { slowRam: '1M' })).to.throw("'0' or '512K'");
        expect(() => args('winuae', { kickstart: '/missing/kick13.rom' })).to.throw('Kickstart ROM not found');
        expect(() => args('winuae', 'A500')).to.throw('must be an object');
    });

    it('finds the options that choose another machine', () => {
        expect(machineOverrides(config('winuae', { emulatorArgs: ['-s', 'quickstart=a500,1', '-s', 'filesystem=rw,dh0:/a'] }))).to.deep.equal(['quickstart=a500,1']);
        expect(machineOverrides(config('fs-uae', { emulatorArgs: ['--chip_memory=2048', '--automatic_input_grab=0'] }))).to.deep.equal(['--chip_memory=2048']);
        expect(machineOverrides(config('copperline', { copperlineOptions: { model: 'A1200', factory: true } }))).to.deep.equal(['model']);
    });

    it('replaces the CPU of vasm', () => {
        expect(vasmArgsFor68000(['-m68020', '-Fhunk', '-m68882'])).to.deep.equal(['-m68000', '-Fhunk']);
        expect(vasmArgsFor68000(['-Fhunk', '-m68000', '-m68020up'])).to.deep.equal(['-Fhunk', '-m68000']);
        expect(vasmArgsFor68000(['-m68000', '-Fhunk'])).to.equal(undefined);
        expect(vasmArgsFor68000(undefined)).to.equal(undefined);
    });
});

describe('Configure the machine in the files of the project', () => {
    const machine: MachineConfiguration = { model: 'A500', slowRam: '0' };
    const parseStrict = (text: string) => {
        const errors: ParseError[] = [];
        const value = parse(text, errors, { allowTrailingComma: true });
        expect(errors, text).to.deep.equal([]);
        return value;
    };

    it('updates the example project and keeps its comments', () => {
        const text = fs.readFileSync(path.join(EXAMPLE, 'launch.json'), 'utf8');
        const result = setLaunchMachine(text, machine);
        const comments = (s: string) => s.match(/^\s*\/\/.*$/gm);
        expect(comments(result.text)).to.deep.equal(comments(text));
        for (const c of parseStrict(result.text).configurations) {
            expect(c.machine).to.deep.equal(c.request === 'launch' ? machine : undefined);
        }
        expect(result.overridden).to.deep.equal([]);
        expect(currentMachine(result.text)).to.deep.equal(machine);
    });

    it('adds the machine to a configuration, also with trailing commas', () => {
        for (const body of [
            '"type": "amiga-assembly", "request": "launch", "name": "A",',
            '"name": "A", "type": "amiga-assembly", "request": "launch", "emulatorType": "fs-uae",',
            '"type": "amiga-assembly", "request": "launch", "name": "A", "emulatorType": "winuae", "emulatorArgs": ["-s", "quickstart=a1200,0",]'
        ]) {
            const result = setLaunchMachine(`{ "configurations": [ { ${body} }, ] }`, machine);
            expect(parseStrict(result.text).configurations[0].machine).to.deep.equal(machine);
            expect(result.overridden).to.deep.equal(body.includes('quickstart') ? ['A'] : []);
        }
    });

    it('creates a configuration when there is none', () => {
        const other = '{ "type": "node", "request": "launch", "name": "Other" }';
        for (const text of ['', '{}', '{ "version": "0.2.0", "configurations": [] }', `{ "configurations": [ ${other}, ] }`]) {
            const { configurations } = parseStrict(setLaunchMachine(text, machine, 'uae/dh0/demo').text);
            expect(configurations).to.have.length(text.includes('node') ? 2 : 1);
            expect(configurations[0]).to.deep.include({ type: 'amiga-assembly', program: '${workspaceFolder}/uae/dh0/demo', machine });
        }
    });

    it('changes the CPU of the build tasks only', () => {
        const text = `{ "tasks": [
            // main build
            { "type": "amigaassembly", "vasm": { "args": ["-m68020", "-Fhunk"] } },
            { "type": "shell", "vasm": { "args": ["-m68020"] } },
        ] }`;
        const result = setTasksCpu(text);
        expect(result).to.contain('// main build');
        const { tasks } = parseStrict(result ?? '');
        expect(tasks[0].vasm.args).to.deep.equal(['-m68000', '-Fhunk']);
        expect(tasks[1].vasm.args).to.deep.equal(['-m68020']);
        expect(setTasksCpu(result ?? '')).to.equal(undefined);
        expect(setTasksCpu('')).to.equal(undefined);
    });

    it('runs the command on the files of a project', async () => {
        temp.track();
        const root = temp.mkdirSync('machine');
        const file = (name: string) => path.join(root, '.vscode', name);
        const read = (name: string) => parseStrict(fs.readFileSync(file(name), 'utf8'));
        const window = vscode.window as unknown as Record<string, unknown>;
        const names = ['showQuickPick', 'showInformationMessage', 'showWarningMessage'];
        const originals = names.map((n) => window[n]);
        let memory = 0;
        let picks = 0;
        // First question: the memory. Second one: the default ROM, after "keep" if there is one
        window.showQuickPick = async (items: { choice?: string }[]) =>
            picks++ % 2 === 0 ? items[memory] : items.find((i) => i.choice === 'default');
        window.showInformationMessage = async () => undefined;
        window.showWarningMessage = async (_message: string, answer?: string) => answer;
        try {
            // No file: launch.json is created
            await configureMachine(vscode.Uri.file(root));
            expect(read('launch.json').configurations[0].machine).to.deep.equal({ model: 'A500', slowRam: '512K' });
            // Existing files
            fs.writeFileSync(file('tasks.json'), '{ "tasks": [{ "type": "amigaassembly", "vasm": { "args": ["-m68020"] } }] }');
            memory = 1;
            await configureMachine(vscode.Uri.file(root));
            expect(read('launch.json').configurations).to.have.length(1);
            expect(read('launch.json').configurations[0].machine).to.deep.equal({ model: 'A500', slowRam: '0' });
            expect(read('tasks.json').tasks[0].vasm.args).to.deep.equal(['-m68000']);
            // Canceled: nothing changes
            window.showQuickPick = async () => undefined;
            const before = fs.readFileSync(file('launch.json'), 'utf8');
            await configureMachine(vscode.Uri.file(root));
            expect(fs.readFileSync(file('launch.json'), 'utf8')).to.equal(before);
        } finally {
            names.forEach((n, i) => { window[n] = originals[i]; });
        }
    });

    it('finds the program of the build', () => {
        expect(programOfTasks(fs.readFileSync(path.join(EXAMPLE, 'tasks.json'), 'utf8'))).to.equal('uae/dh0/gencop');
        expect(programOfTasks('')).to.equal(undefined);
    });
});
