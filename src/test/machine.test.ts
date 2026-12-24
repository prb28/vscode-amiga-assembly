import { expect } from 'chai';
import { parse, ParseError } from 'jsonc-parser';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { AmigaAssemblyConfigurationProvider } from '../extension';
import * as temp from './temp';
import {
    AmigaModel, applyMachine, compactMachine, copperlineOptions, fsUaeArgs, MachineConfiguration, machineOverrides, MODELS,
    resolveMachine, uaeArgs, vasmArgsFor, vasmCpuOf
} from '../machine';
import {
    applyToProject, buildCpuOfTasks, configureMachine, currentMachine, isBuiltFor, launchEmulators, programOfTasks, setLaunchMachine, setTasksCpu
} from '../machineCommand';

const EXAMPLE = path.join(__dirname, '..', '..', 'resources', 'examples', 'vscode-amiga-wks-example', '.vscode');
const ROM = __filename; // any existing file

/** Options of WinUAE, without the "-s" before each of them */
const uae = (machine: MachineConfiguration) => uaeArgs(resolveMachine(machine)).filter((a) => a !== '-s');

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

    it('completes a machine with the standard configuration of its model', () => {
        expect(resolveMachine({})).to.deep.equal({
            model: 'A500', cpu: '68000', fpu: false, chipset: 'OCS', chipRam: '512K', slowRam: '512K', fastRam: '0', video: 'PAL', kickstart: undefined
        });
        expect(resolveMachine({ model: 'A4000' })).to.include({ cpu: '68040', fpu: true, chipset: 'AGA', chipRam: '2M', fastRam: '4M' });
        // A 68040 or 68060 has its FPU, unless it is disabled
        expect(resolveMachine({ model: 'A1200', cpu: '68060' }).fpu).to.equal(true);
        expect(resolveMachine({ model: 'A1200', cpu: '68030' }).fpu).to.equal(false);
        expect(resolveMachine({ model: 'A4000', fpu: false }).fpu).to.equal(false);
        // The A500 with ECS can have 1 MB of chip RAM, with OCS only 512 KB
        expect(resolveMachine({ model: 'A500', chipset: 'ECS', chipRam: '1M' }).chipRam).to.equal('1M');
        for (const model of Object.keys(MODELS)) {
            expect(resolveMachine({ model })).to.deep.include({ model, ...MODELS[model as AmigaModel].standard });
        }
    });

    it('chooses the machine with WinUAE', () => {
        expect(uae({})).to.deep.equal([
            'quickstart=a500,0', 'chipset=ocs', 'chipmem_size=1', 'bogomem_size=2', 'fastmem_size=0', 'cpu_model=68000',
            'cpu_24bit_addressing=true', 'fpu_model=0', 'mmu_model=0', 'ntsc=false'
        ]);
        expect(uae({ slowRam: '0', kickstart: ROM })).to.include.members(['bogomem_size=0', `kickstart_rom_file=${ROM}`]);
        expect(uae({ model: 'A1200', cpu: '68030', fpu: true, fastRam: '8M', video: 'NTSC' })).to.include.members([
            'quickstart=a1200,0', 'chipset=aga', 'chipmem_size=4', 'fastmem_size=8', 'cpu_model=68030', 'cpu_24bit_addressing=false',
            'fpu_model=68882', 'ntsc=true'
        ]);
        // No motherboard RAM nor JIT, that the A3000 and A4000 configurations of WinUAE have
        expect(uae({ model: 'A4000', cpu: '68060' })).to.include.members(['quickstart=a4000,1', 'fpu_model=68060', 'a3000mem_size=0', 'cachesize=0']);
        expect(uae({ model: 'A1200' })).to.include('cpu_24bit_addressing=true');
        // The quickstart option resets the others: it is the first one
        expect(uae({ model: 'CD32' })[0]).to.equal('quickstart=cd32,0');
    });

    it('chooses the machine with FS-UAE', () => {
        expect(fsUaeArgs(resolveMachine({}))).to.deep.equal([
            '--amiga_model=A500', '--chip_memory=512', '--slow_memory=512', '--fast_memory=0', '--cpu=68000', '--fpu=0',
            '--uae_ntsc=false', '--uae_chipset=ocs'
        ]);
        expect(fsUaeArgs(resolveMachine({ model: 'A4000', fpu: false }))).to.include.members(['--amiga_model=A4000/040', '--cpu=68LC040', '--fpu=0', '--uae_a3000mem_size=0']);
        // AROS does not start on its 68EC020
        expect(fsUaeArgs(resolveMachine({ model: 'A1200' }))).to.include('--cpu=68020');
        expect(fsUaeArgs(resolveMachine({ model: 'A1200', kickstart: ROM }))).to.include.members(['--cpu=68EC020', `--kickstart_file=${ROM}`]);
    });

    it('chooses the machine with Copperline', () => {
        expect(copperlineOptions(resolveMachine({}))).to.deep.equal({
            model: 'A500OCS', chipset: 'OCS', cpu: '68000', fpu: false, chip: '512K', slow: '512K', fast: '0', ntsc: false
        });
        expect(copperlineOptions(resolveMachine({ model: 'A500+', video: 'NTSC', kickstart: ROM })))
            .to.include({ model: 'A500Plus', chipset: 'ECS', chip: '1M', ntsc: true, rom: ROM });
        expect(copperlineOptions(resolveMachine({ model: 'CD32' }))).to.include({ cpu: '68EC020' });
        // Without the 4 MB of fast RAM on the motherboard of its A4000
        expect(applyMachine(config('copperline', { machine: { model: 'A4000' }, emulatorArgs: ['--noaudio'] })).emulatorArgs)
            .to.deep.equal(['--motherboard', '0', '--noaudio']);
    });

    it('uses the default emulator of the platform when the configuration has none', () => {
        const first = process.platform === 'win32' ? ['-s', 'quickstart=a500,0'] : ['--amiga_model=A500'];
        expect(args(undefined, {}).slice(0, first.length)).to.deep.equal(first);
    });

    it('gives priority to the options of the emulator', () => {
        // The last option wins with WinUAE
        expect(args('winuae', {}, ['-s', 'quickstart=a1200,0']).slice(-2)).to.deep.equal(['-s', 'quickstart=a1200,0']);
        const fsUae = args('fs-uae', { kickstart: ROM }, ['--chip_memory=1024', '--automatic_input_grab=0']);
        expect(fsUae.filter((a: string) => a.startsWith('--chip_memory'))).to.deep.equal(['--chip_memory=1024']);
        expect(fsUae).to.include.members(['--amiga_model=A500', `--kickstart_file=${ROM}`]);
        expect(applyMachine(config('copperline', { copperlineOptions: { slow: '0', factory: true } })).copperlineOptions)
            .to.include({ model: 'A500OCS', chip: '512K', slow: '0', factory: true });
    });

    it('is not used when the options choose a model or a configuration file', () => {
        const machine = { model: 'A500', cpu: '68030' };
        for (const [type, options] of [
            ['winuae', ['-s', 'quickstart=a1200,0']], ['winuae6', ['-f', 'my.uae']], ['fs-uae', ['--amiga_model=A1200']], ['fs-uae', ['C:/my.fs-uae', '--fullscreen=1']],
            ['copperline', ['--model', 'A1200']]
        ] as [string, string[]][]) {
            const original = config(type, { machine, emulatorArgs: options });
            expect(applyMachine(original).emulatorArgs, options.join(' ')).to.deep.equal(options);
            expect(applyMachine(original)).not.to.have.any.keys('machine', 'copperlineOptions');
            expect(machineOverrides(original), options.join(' ')).to.have.length(1);
        }
        // The CPU, chipset and motherboard of the machine must not change the one chosen
        for (const copperlineOptions of [{ model: 'A1200', headless: true }, { config: 'my.toml' }]) {
            const resolved = applyMachine(config('copperline', { machine: { model: 'A4000' }, copperlineOptions }));
            expect(resolved.copperlineOptions).to.deep.equal(copperlineOptions);
            expect(resolved.emulatorArgs).to.equal(undefined);
        }
    });

    it('emulates a 68030 cycle by cycle, for the profiler', () => {
        for (const model of ['A500', 'A1200', 'A3000', 'A4000']) {
            expect(uae({ model, cpu: '68030' })).to.include.members(['cycle_exact=true', 'cpu_speed=real']);
            expect(fsUaeArgs(resolveMachine({ model, cpu: '68030' }))).to.include.members(['--uae_cycle_exact=true', '--uae_cpu_speed=real', '--uae_mmu_model=0']);
        }
        expect(uae({ model: 'A4000' })).not.to.include('cycle_exact=true');
        // FS-UAE does not start AROS without fast RAM when there is a MMU, nor the A4000 without MMU at the fastest speed
        for (const machine of [{ model: 'A1200', cpu: '68040' }, { model: 'A4000' }, { model: 'A4000', cpu: '68060' }]) {
            expect(fsUaeArgs(resolveMachine(machine))).to.include.members(['--uae_mmu_model=0', '--uae_cpu_speed=real']).and.not.to.include('--uae_cycle_exact=true');
        }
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
        expect(() => args('winuae', { model: 'A1000' })).to.throw("'A1000' is not supported");
        expect(() => args('winuae', { slowRam: '1M' })).to.throw("'0', '512K'");
        expect(() => args('winuae', { model: 'A1200', slowRam: '512K' })).to.throw('slow RAM');
        expect(() => args('winuae', { chipRam: '1M' })).to.throw('chip RAM');
        expect(() => args('winuae', { model: 'A1200', chipset: 'ECS' })).to.throw('chipset');
        expect(() => args('winuae', { model: 'A3000', cpu: '68000' })).to.throw('CPU');
        expect(() => args('winuae', { cpu: '68010', fpu: true })).to.throw('cannot have an FPU');
        expect(() => args('winuae', { kickstart: '/missing/kick13.rom' })).to.throw('Kickstart ROM not found');
        expect(() => args('winuae', 'A500')).to.throw('must be an object');
        // The WinUAE of the extension does not start a CD32 with AROS
        expect(() => args('winuae', { model: 'CD32' })).to.throw('Kickstart 3.1');
        expect(args('winuae', { model: 'CD32', kickstart: ROM })).to.include(`kickstart_rom_file=${ROM}`);
        expect(args('winuae6', { model: 'CD32' })).to.include('quickstart=cd32,0');
        // AROS does not start with a recent CPU and very little memory
        for (const [type, machine] of [
            ['winuae', { cpu: '68030', slowRam: '0' }], ['fs-uae', { cpu: '68020', slowRam: '0' }], ['fs-uae', { model: 'A600', cpu: '68030' }]
        ] as [string, MachineConfiguration][]) {
            expect(() => args(type, machine)).to.throw("add a 'fastRam'");
            for (const possible of [{ ...machine, fastRam: '1M' }, { ...machine, kickstart: ROM }]) {
                expect(args(type, possible)).to.be.an('array');
            }
            expect(applyMachine(config('copperline', { machine })).copperlineOptions).to.include({ cpu: resolveMachine(machine).cpu === '68020' ? '68EC020' : machine.cpu });
        }
        for (const machine of [{ slowRam: '0' }, { cpu: '68010', slowRam: '0' }, { model: 'A500+', cpu: '68040' }]) {
            expect(args('fs-uae', machine)).to.be.an('array');
        }
    });

    it('writes only what differs from the standard configuration', () => {
        expect(compactMachine(resolveMachine({ model: 'A1200' }))).to.deep.equal({ model: 'A1200' });
        expect(compactMachine({ model: 'A500', slowRam: '0', video: 'NTSC', kickstart: ROM })).to.deep.equal({ model: 'A500', slowRam: '0', video: 'NTSC', kickstart: ROM });
        expect(compactMachine({ model: 'A1200', cpu: '68030', fpu: true })).to.deep.equal({ model: 'A1200', cpu: '68030', fpu: true });
        expect(compactMachine({ model: 'A1200', cpu: '68040', fpu: true })).to.deep.equal({ model: 'A1200', cpu: '68040' });
        expect(compactMachine({ model: 'A500', chipset: 'ECS', chipRam: '1M' })).to.deep.equal({ model: 'A500', chipset: 'ECS', chipRam: '1M' });
        for (const model of Object.keys(MODELS)) {
            const machine = resolveMachine({ model, video: 'NTSC' });
            expect(resolveMachine(compactMachine(machine))).to.deep.equal(machine);
        }
    });

    it('finds the options that choose another machine', () => {
        expect(machineOverrides(config('winuae', { emulatorArgs: ['-s', 'quickstart=a500,1', '-s', 'filesystem=rw,dh0:/a'] }))).to.deep.equal(['quickstart=a500,1']);
        expect(machineOverrides(config('fs-uae', { emulatorArgs: ['--chip_memory=2048', '--automatic_input_grab=0'] }))).to.deep.equal(['--chip_memory=2048']);
        expect(machineOverrides(config('copperline', { copperlineOptions: { model: 'A1200', factory: true } }))).to.deep.equal(['model']);
    });

    it('sets the CPU and FPU of vasm', () => {
        const a500 = { cpu: '68000', fpu: false } as const;
        expect(vasmArgsFor(['-m68020', '-Fhunk', '-m68882'], a500)).to.deep.equal(['-m68000', '-Fhunk']);
        expect(vasmArgsFor(['-Fhunk', '-m68000', '-m68020up'], a500)).to.deep.equal(['-Fhunk', '-m68000']);
        expect(vasmArgsFor(['-m68000', '-Fhunk'], a500)).to.equal(undefined);
        expect(vasmArgsFor(['-Fhunk'], a500)).to.equal(undefined);
        expect(vasmArgsFor(['-m68000', '-Fhunk'], { cpu: '68030', fpu: true })).to.deep.equal(['-m68030', '-m68882', '-Fhunk']);
        expect(vasmArgsFor(['-Fhunk'], { cpu: '68040', fpu: true })).to.deep.equal(['-m68040', '-Fhunk']);
        expect(vasmArgsFor(undefined, a500)).to.equal(undefined);
        expect(vasmCpuOf(['-m68020', '-m68881', '-Fhunk'])).to.equal('68020');
        expect(vasmCpuOf(['-Fhunk'])).to.equal('68000');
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
        expect(launchEmulators(text).map((e) => e.type)).to.deep.equal(['winuae', 'winuae6', 'fs-uae', 'copperline', 'winuae', 'fs-uae']);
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

    it('changes only the configurations chosen', () => {
        const a = '{ "type": "amiga-assembly", "request": "launch", "name": "A", "machine": { "model": "A500" } }';
        const b = '{ "type": "amiga-assembly", "request": "launch", "name": "B", "machine": { "model": "A1200" } }';
        const c = '{ "type": "amiga-assembly", "request": "launch", "name": "C" }';
        const text = `{ "configurations": [ ${a}, ${b}, ${c} ] }`;
        // The view first shows the machine of A: B and C are not checked
        expect(launchEmulators(text).map((e) => [e.name, e.model, e.selected])).to.deep.equal([
            ['A', 'Amiga 500', true], ['B', 'Amiga 1200', false], ['C', undefined, false]
        ]);
        const { configurations } = parseStrict(setLaunchMachine(text, { model: 'A4000' }, undefined, ['B']).text);
        expect(configurations.map((x: { machine?: unknown }) => x.machine)).to.deep.equal([{ model: 'A500' }, { model: 'A4000' }, undefined]);
        expect(() => setLaunchMachine(text, machine, undefined, [])).to.throw('at least one');
        // No machine yet: all of them. The same machine written differently is the same one
        expect(launchEmulators(`{ "configurations": [ ${c} ] }`)[0].selected).to.equal(true);
        const same = a.replace('"A500"', '"A500", "cpu": "68000"');
        expect(launchEmulators(`{ "configurations": [ ${a}, ${same} ] }`).map((e) => e.selected)).to.deep.equal([true, true]);
    });

    it('does not change a file with a syntax error', async () => {
        const launch = '{ "configurations": [\n { "type": "amiga-assembly", "request": "launch", "name": "A" "program": "a" } ] }';
        expect(() => setLaunchMachine(launch, machine)).to.throw('launch.json has a syntax error, line 2');
        expect(() => setLaunchMachine('{ "configurations": {} }', machine)).to.throw('a list of "configurations"');
        expect(() => setTasksCpu('{ "tasks": [ { "type": "amigaassembly", "vasm": { "args": ["-m68020"] ] }', machine)).to.throw('tasks.json has a syntax error');
        // Neither the other file
        temp.track();
        const root = temp.mkdirSync('machineinvalid');
        fs.mkdirSync(path.join(root, '.vscode'));
        const valid = '{ "configurations": [] }';
        fs.writeFileSync(path.join(root, '.vscode', 'launch.json'), valid);
        fs.writeFileSync(path.join(root, '.vscode', 'tasks.json'), '{ "tasks": [ }');
        let error: Error | undefined;
        await applyToProject(vscode.Uri.file(root), machine, true).catch((e) => { error = e; });
        expect(error?.message).to.contain('tasks.json');
        expect(fs.readFileSync(path.join(root, '.vscode', 'launch.json'), 'utf8')).to.equal(valid);
    });

    it('does not make a task assemble', () => {
        const adf = '{ "type": "amigaassembly", "adfgenerator": { "enabled": true } }';
        const vasm = '{ "type": "amigaassembly", "vasm": { "enabled": true, "args": ["-m68020"] } }';
        expect(setTasksCpu(`{ "tasks": [ ${adf} ] }`, { model: 'A1200' })).to.equal(undefined);
        expect(buildCpuOfTasks(`{ "tasks": [ ${adf} ] }`)).to.equal(undefined);
        expect(buildCpuOfTasks(`{ "tasks": [ ${adf}, ${vasm} ] }`)?.cpu).to.equal('68020');
    });

    it('knows whether the build is for the CPU of the machine', () => {
        const tasks = '{ "tasks": [ { "type": "amigaassembly", "vasm": { "args": ["-m68020"] } } ] }';
        expect(isBuiltFor(tasks, { model: 'A1200' })).to.equal(true);
        expect(isBuiltFor(tasks, { model: 'A500' })).to.equal(false);
        expect(isBuiltFor('{ "tasks": [ }', { model: 'A500' })).to.equal(false);
    });

    it('creates a configuration when there is none', () => {
        const other = '{ "type": "node", "request": "launch", "name": "Other" }';
        for (const text of ['', '{}', '{ "version": "0.2.0", "configurations": [] }', `{ "configurations": [ ${other}, ] }`]) {
            const { configurations } = parseStrict(setLaunchMachine(text, machine, 'uae/dh0/demo').text);
            expect(configurations).to.have.length(text.includes('node') ? 2 : 1);
            expect(configurations[0]).to.deep.include({ type: 'amiga-assembly', name: 'Amiga 500 Debug', program: '${workspaceFolder}/uae/dh0/demo', machine });
        }
    });

    it('changes the CPU of the build tasks only', () => {
        const text = `{ "tasks": [
            // main build
            { "type": "amigaassembly", "vasm": { "args": ["-m68020", "-Fhunk"] } },
            { "type": "shell", "vasm": { "args": ["-m68020"] } },
        ] }`;
        expect(buildCpuOfTasks(text)).to.deep.equal({ cpu: '68020', options: '-m68020' });
        const result = setTasksCpu(text, machine);
        expect(result).to.contain('// main build');
        const { tasks } = parseStrict(result ?? '');
        expect(tasks[0].vasm.args).to.deep.equal(['-m68000', '-Fhunk']);
        expect(tasks[1].vasm.args).to.deep.equal(['-m68020']);
        expect(setTasksCpu(result ?? '', machine)).to.equal(undefined);
        expect(parseStrict(setTasksCpu(result ?? '', { model: 'A3000' }) ?? '').tasks[0].vasm.args).to.deep.equal(['-m68030', '-m68882', '-Fhunk']);
        expect(setTasksCpu('', machine)).to.equal(undefined);
        expect(buildCpuOfTasks('')).to.equal(undefined);
    });

    it('writes the machine in the files of a project', async () => {
        temp.track();
        const root = temp.mkdirSync('machine');
        const file = (name: string) => path.join(root, '.vscode', name);
        const read = (name: string) => parseStrict(fs.readFileSync(file(name), 'utf8'));
        // No file: launch.json is created
        expect(await applyToProject(vscode.Uri.file(root), resolveMachine({ model: 'A500' }), true)).to.contain('Amiga 500');
        expect(read('launch.json').configurations[0].machine).to.deep.equal({ model: 'A500' });
        // Existing files
        fs.writeFileSync(file('tasks.json'), '{ "tasks": [{ "type": "amigaassembly", "vasm": { "args": ["-m68000", "-Fhunk"] } }] }');
        await applyToProject(vscode.Uri.file(root), { ...resolveMachine({ model: 'A1200' }), fastRam: '4M' }, false);
        expect(read('launch.json').configurations).to.have.length(1);
        expect(read('launch.json').configurations[0].machine).to.deep.equal({ model: 'A1200', fastRam: '4M' });
        expect(read('tasks.json').tasks[0].vasm.args).to.deep.equal(['-m68000', '-Fhunk']);
        expect(await applyToProject(vscode.Uri.file(root), { model: 'A1200' }, true)).to.contain('assembled for its CPU');
        expect(read('tasks.json').tasks[0].vasm.args).to.deep.equal(['-m68020', '-Fhunk']);
        // A machine that is not possible: nothing changes
        const before = fs.readFileSync(file('launch.json'), 'utf8');
        let error: Error | undefined;
        await applyToProject(vscode.Uri.file(root), { model: 'A1200', cpu: '68000' }, true).catch((e) => { error = e; });
        expect(error?.message).to.contain('CPU');
        expect(fs.readFileSync(file('launch.json'), 'utf8')).to.equal(before);
    });

    it('opens the view of a project', async () => {
        const extension = vscode.extensions.getExtension('prb28.amiga-assembly');
        expect(extension).not.to.equal(undefined);
        temp.track();
        const root = vscode.Uri.file(temp.mkdirSync('machineview'));
        const view = await configureMachine(extension?.extensionUri ?? root, root);
        try {
            for (let i = 0; i < 50 && !view?.panel.webview.html; i++) {
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
            expect(view?.panel.title).to.equal('Amiga machine');
            // Only one view for a project
            expect(await configureMachine(extension?.extensionUri ?? root, root)).to.equal(view);
            expect(view?.panel.webview.html).to.contain('<h1>Amiga machine</h1>').and.not.to.contain('{{');
        } finally {
            view?.panel.dispose();
        }
    });

    it('finds the program of the build', () => {
        expect(programOfTasks(fs.readFileSync(path.join(EXAMPLE, 'tasks.json'), 'utf8'))).to.equal('uae/dh0/gencop');
        expect(programOfTasks('')).to.equal(undefined);
    });
});
