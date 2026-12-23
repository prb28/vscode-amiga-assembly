import * as fs from 'fs';
import * as vscode from 'vscode';

export type AmigaModel = 'A500' | 'A500+' | 'A600' | 'A1200' | 'A3000' | 'A4000' | 'CD32';
export type Cpu = '68000' | '68010' | '68020' | '68030' | '68040' | '68060';
export type Chipset = 'OCS' | 'ECS' | 'AGA';
export type ChipRam = '512K' | '1M' | '2M';
/** Slow RAM of the machine (trapdoor expansion, at $C00000) */
export type SlowRam = '0' | '512K';
/** Zorro II fast RAM */
export type FastRam = '0' | '1M' | '2M' | '4M' | '8M';
export type Video = 'PAL' | 'NTSC';

/**
 * Amiga to emulate: the "machine" property of a launch configuration.
 * The same property works with all the emulators. Only the model is needed: the other properties change its
 * standard configuration, as an expansion would.
 */
export interface MachineConfiguration {
    model?: AmigaModel | string;
    cpu?: Cpu | string;
    /** Floating point unit: a 68882 with a 68020 or 68030, the one of the CPU with a 68040 or 68060 */
    fpu?: boolean;
    chipset?: Chipset | string;
    chipRam?: ChipRam | string;
    slowRam?: SlowRam | string;
    fastRam?: FastRam | string;
    video?: Video | string;
    /** Path of a Kickstart ROM. When it is not set: the free AROS ROM, or a Kickstart that the official WinUAE knows */
    kickstart?: string;
}

/** A machine with all its properties */
export interface Machine {
    model: AmigaModel;
    cpu: Cpu;
    fpu: boolean;
    chipset: Chipset;
    chipRam: ChipRam;
    slowRam: SlowRam;
    fastRam: FastRam;
    video: Video;
    kickstart?: string;
}

export interface ModelInfo {
    name: string;
    year: number;
    /** Its standard configuration */
    standard: Omit<Machine, 'model' | 'kickstart'>;
    /** Kickstart it was sold with */
    kickstart: string;
    description: string;
    cpus: Cpu[];
    chipsets: Chipset[];
    chipRams: ChipRam[];
    /** Its 68020 has only 24 address lines (68EC020) */
    ec020: boolean;
    /** It has a trapdoor slot for slow RAM */
    slowRam: boolean;
}

export const CPUS: Cpu[] = ['68000', '68010', '68020', '68030', '68040', '68060'];
export const SLOW_RAMS: SlowRam[] = ['0', '512K'];
export const FAST_RAMS: FastRam[] = ['0', '1M', '2M', '4M', '8M'];

const STANDARD = { fpu: false, slowRam: '0', fastRam: '0', video: 'PAL' } as const;

/** The Amiga models, in the order of their release */
export const MODELS: Record<AmigaModel, ModelInfo> = {
    A500: {
        name: 'Amiga 500', year: 1987, kickstart: '1.3',
        description: 'The most sold Amiga, for most games and demos. Original chipset (OCS), 512 KB of chip RAM and the 512 KB trapdoor expansion.',
        standard: { ...STANDARD, cpu: '68000', chipset: 'OCS', chipRam: '512K', slowRam: '512K' },
        cpus: CPUS, chipsets: ['OCS', 'ECS'], chipRams: ['512K', '1M'], ec020: true, slowRam: true
    },
    'A500+': {
        name: 'Amiga 500+', year: 1991, kickstart: '2.04',
        description: 'An Amiga 500 with the enhanced chipset (ECS) and 1 MB of chip RAM.',
        standard: { ...STANDARD, cpu: '68000', chipset: 'ECS', chipRam: '1M' },
        cpus: CPUS, chipsets: ['ECS'], chipRams: ['1M', '2M'], ec020: true, slowRam: true
    },
    A600: {
        name: 'Amiga 600', year: 1992, kickstart: '2.05',
        description: 'A compact Amiga, without numeric keypad. Enhanced chipset (ECS), 1 MB of chip RAM.',
        standard: { ...STANDARD, cpu: '68000', chipset: 'ECS', chipRam: '1M' },
        cpus: CPUS, chipsets: ['ECS'], chipRams: ['1M', '2M'], ec020: true, slowRam: false
    },
    A1200: {
        name: 'Amiga 1200', year: 1992, kickstart: '3.0 or 3.1',
        description: 'The AGA chipset: 256 colors, wider sprites and faster fetch. 68020 at 14 MHz, 2 MB of chip RAM.',
        standard: { ...STANDARD, cpu: '68020', chipset: 'AGA', chipRam: '2M' },
        cpus: ['68020', '68030', '68040', '68060'], chipsets: ['AGA'], chipRams: ['2M'], ec020: true, slowRam: false
    },
    A3000: {
        name: 'Amiga 3000', year: 1990, kickstart: '2.04',
        description: 'A 32-bit workstation: 68030 and its FPU, enhanced chipset (ECS), 1 MB of chip RAM and 1 MB of fast RAM.',
        standard: { ...STANDARD, cpu: '68030', fpu: true, chipset: 'ECS', chipRam: '1M', fastRam: '1M' },
        cpus: ['68030', '68040', '68060'], chipsets: ['ECS'], chipRams: ['1M', '2M'], ec020: false, slowRam: false
    },
    A4000: {
        name: 'Amiga 4000', year: 1992, kickstart: '3.0 or 3.1',
        description: 'The fastest Amiga: 68040 at 25 MHz, AGA chipset, 2 MB of chip RAM and 4 MB of fast RAM.',
        standard: { ...STANDARD, cpu: '68040', fpu: true, chipset: 'AGA', chipRam: '2M', fastRam: '4M' },
        cpus: ['68030', '68040', '68060'], chipsets: ['AGA'], chipRams: ['2M'], ec020: false, slowRam: false
    },
    CD32: {
        name: 'Amiga CD32', year: 1993, kickstart: '3.1, with the CD32 extended ROM',
        description: 'The console: an Amiga 1200 without keyboard, with a CD drive and a gamepad.',
        standard: { ...STANDARD, cpu: '68020', chipset: 'AGA', chipRam: '2M' },
        cpus: ['68020'], chipsets: ['AGA'], chipRams: ['2M'], ec020: true, slowRam: false
    }
};

export const DEFAULT_MODEL: AmigaModel = 'A500';

/** Emulator options that choose the machine: in emulatorArgs, they have priority over the "machine" property */
const UAE_MACHINE_OPTIONS = /^(quickstart|chipset|chipset_compatible|chipmem_size|bogomem_size|fastmem_size|a3000mem_size|cpu_model|cpu_type|fpu_model|cpu_24bit_addressing|ntsc|kickstart_rom_file)=/;
const FS_UAE_MACHINE_OPTIONS = /^--(amiga_model|chip_memory|slow_memory|fast_memory|cpu|fpu|ntsc_mode|uae_ntsc|uae_chipset|kickstart_file)=/;
/**
 * Emulator options that choose the whole machine: a model, or a configuration file. The "machine" property is then not
 * used at all: its CPU, chipset and memories would change the machine chosen.
 */
const UAE_WHOLE_MACHINE = /^(quickstart=|-f$|-config=)/;
const FS_UAE_WHOLE_MACHINE = /^(--amiga_model=.*|(?!--).*\.fs-uae)$/i;
const COPPERLINE_WHOLE_MACHINE = /^--(model|config)(=|$)/;

/** Emulator used when the launch configuration has none: see uae-dap */
function emulatorTypeOf(config: vscode.DebugConfiguration): string {
    return config.emulatorType ?? (process.platform === 'win32' ? 'winuae' : 'fs-uae');
}

/** Size in KB of '512K', '2M'... */
export function kilobytes(size: string): number {
    return parseInt(size) * (size.endsWith('M') ? 1024 : 1);
}

function choice<T extends string>(name: string, value: unknown, allowed: readonly T[], model: string): T {
    if (!allowed.includes(value as T)) {
        throw new Error(`The ${name} '${value}' is not possible on an ${model}: use ${allowed.map((v) => `'${v}'`).join(', ')}.`);
    }
    return value as T;
}

/**
 * Checks the "machine" property, and completes it with the standard configuration of its model
 * @throws an error to show to the user
 */
export function resolveMachine(machine: unknown): Machine {
    if (typeof machine !== 'object' || machine === null || Array.isArray(machine)) {
        throw new Error("'machine' must be an object, for example { \"model\": \"A500\" }.");
    }
    const config = machine as MachineConfiguration;
    const model = config.model ?? DEFAULT_MODEL;
    if (!(model in MODELS)) {
        throw new Error(`The machine model '${model}' is not supported: use ${Object.keys(MODELS).map((m) => `'${m}'`).join(', ')}.`);
    }
    const info = MODELS[model as AmigaModel];
    const m = info.standard;
    const cpu = choice('CPU', config.cpu ?? m.cpu, info.cpus, model);
    const fpu = config.fpu ?? (config.cpu === undefined ? m.fpu : ['68040', '68060'].includes(cpu));
    if (typeof fpu !== 'boolean') {
        throw new Error("'fpu' must be true or false.");
    }
    if (fpu && (cpu === '68000' || cpu === '68010')) {
        throw new Error(`A ${cpu} cannot have an FPU: choose a 68020 or more recent CPU.`);
    }
    const chipset = choice('chipset', config.chipset ?? m.chipset, info.chipsets, model);
    const chipRams = chipset === 'OCS' ? info.chipRams.filter((c) => kilobytes(c) <= 512) : info.chipRams;
    const chipRam = choice('chip RAM', config.chipRam ?? (chipRams.includes(m.chipRam) ? m.chipRam : chipRams[chipRams.length - 1]), chipRams, model);
    const slowRam = choice('slow RAM', config.slowRam ?? m.slowRam, info.slowRam ? SLOW_RAMS : ['0'], model);
    const fastRam = choice('fast RAM', config.fastRam ?? m.fastRam, FAST_RAMS, model);
    const video = choice('video', config.video ?? m.video, ['PAL', 'NTSC'], model);
    const { kickstart } = config;
    if (kickstart !== undefined && (typeof kickstart !== 'string' || !fs.existsSync(kickstart))) {
        throw new Error(
            `Kickstart ROM not found: '${kickstart}'. Change 'kickstart' in the 'machine' of your launch configuration, ` +
            'or remove it to use the default ROM of the emulator.'
        );
    }
    return { model: model as AmigaModel, cpu, fpu, chipset, chipRam, slowRam, fastRam, video, kickstart: kickstart || undefined };
}

/**
 * The "machine" property for a machine: its model, and only what differs from its standard configuration
 * @throws an error when the machine is not possible
 */
export function compactMachine(machine: MachineConfiguration): MachineConfiguration {
    const { kickstart, ...hardware } = machine;
    const wanted = resolveMachine(hardware);
    const compact: MachineConfiguration = { model: wanted.model };
    for (const key of ['cpu', 'fpu', 'chipset', 'chipRam', 'slowRam', 'fastRam', 'video'] as const) {
        if (resolveMachine(compact)[key] !== wanted[key]) {
            (compact as Record<string, unknown>)[key] = wanted[key];
        }
    }
    if (kickstart) {
        compact.kickstart = kickstart;
    }
    return compact;
}

/** The 68020 has 24 address lines: 68EC020 */
function is24Bit(machine: Machine): boolean {
    return machine.cpu < '68020' || (machine.cpu === '68020' && MODELS[machine.model].ec020);
}

const UAE_QUICKSTART: Record<AmigaModel, string> = {
    A500: 'a500,0', 'A500+': 'a500+,0', A600: 'a600,0', A1200: 'a1200,0', A3000: 'a3000,0', A4000: 'a4000,1', CD32: 'cd32,0'
};

/**
 * Options of WinUAE for a machine: its quickstart configuration (it resets all the options given before it),
 * then the hardware changed explicitly.
 */
export function uaeArgs(machine: Machine): string[] {
    const { model, cpu, fpu, chipset, chipRam, slowRam, fastRam, video, kickstart } = machine;
    const options = [
        `quickstart=${UAE_QUICKSTART[model]}`,
        `chipset=${chipset.toLowerCase()}`,
        `chipmem_size=${kilobytes(chipRam) / 512}`,
        `bogomem_size=${kilobytes(slowRam) / 256}`,
        `fastmem_size=${kilobytes(fastRam) / 1024}`,
        `cpu_model=${cpu}`,
        `cpu_24bit_addressing=${is24Bit(machine)}`,
        `fpu_model=${!fpu ? 0 : cpu >= '68040' ? cpu : 68882}`,
        // The MMU of the 68030 of the A3000 configuration: the WinUAE of uae-dap does not start with another CPU
        'mmu_model=0',
        `ntsc=${video === 'NTSC'}`
    ];
    if (cpu === '68030') {
        // The A3000 and A4000 configurations run it as fast as possible: the profiler has no cycles to count then
        options.push('cycle_exact=true', 'cpu_speed=real');
    }
    if (model === 'A3000' || model === 'A4000') {
        // Their quickstart configurations have 8 MB of fast RAM on the motherboard, and the JIT, that breaks debugging
        options.push('a3000mem_size=0', 'cachesize=0');
    }
    if (kickstart) {
        options.push(`kickstart_rom_file=${kickstart}`);
    }
    return options.flatMap((option) => ['-s', option]);
}

const FS_UAE_MODEL: Record<AmigaModel, string> = {
    A500: 'A500', 'A500+': 'A500+', A600: 'A600', A1200: 'A1200', A3000: 'A3000', A4000: 'A4000/040', CD32: 'CD32'
};

export function fsUaeArgs(machine: Machine): string[] {
    const { model, cpu, fpu, chipset, chipRam, slowRam, fastRam, video, kickstart } = machine;
    // AROS, its default ROM, does not start on a 68EC020 (A1200, CD32): a 68020 runs the same programs
    const ec020 = cpu === '68020' && is24Bit(machine) && kickstart !== undefined;
    const args = [
        `--amiga_model=${FS_UAE_MODEL[model]}`,
        `--chip_memory=${kilobytes(chipRam)}`,
        `--slow_memory=${kilobytes(slowRam)}`,
        `--fast_memory=${kilobytes(fastRam)}`,
        `--cpu=${ec020 ? '68EC020' : cpu >= '68040' && !fpu ? cpu.replace('680', '68LC0') : cpu}`,
        `--fpu=${!fpu ? 0 : cpu >= '68040' ? cpu : 68882}`,
        // The FS-UAE of uae-dap ignores ntsc_mode
        `--uae_ntsc=${video === 'NTSC'}`,
        `--uae_chipset=${chipset.toLowerCase()}`
    ];
    if (cpu >= '68030') {
        // With the MMU, AROS does not start without fast RAM, and the CPU cannot be cycle exact.
        // Without it, the A4000 does not start with a CPU as fast as possible.
        args.push('--uae_mmu_model=0', '--uae_cpu_speed=real');
    }
    if (cpu === '68030') {
        // The profiler needs it
        args.push('--uae_cycle_exact=true');
    }
    if (model === 'A3000' || model === 'A4000') {
        args.push('--uae_a3000mem_size=0');
    }
    if (kickstart) {
        args.push(`--kickstart_file=${kickstart}`);
    }
    return args;
}

const COPPERLINE_MODEL: Record<AmigaModel, string> = {
    A500: 'A500', 'A500+': 'A500Plus', A600: 'A600', A1200: 'A1200', A3000: 'A3000', A4000: 'A4000', CD32: 'CD32'
};

export function copperlineOptions(machine: Machine): Record<string, string | boolean> {
    const { model, cpu, fpu, chipset, chipRam, slowRam, fastRam, video, kickstart } = machine;
    const options: Record<string, string | boolean> = {
        model: model === 'A500' && chipset === 'OCS' ? 'A500OCS' : COPPERLINE_MODEL[model],
        chipset,
        cpu: cpu === '68020' && is24Bit(machine) ? '68EC020' : cpu,
        fpu,
        chip: chipRam,
        slow: slowRam,
        fast: fastRam,
        ntsc: video === 'NTSC'
    };
    if (kickstart) {
        options.rom = kickstart;
    }
    return options;
}

/**
 * With a recent CPU and very little memory, AROS stops before it starts the program. The limits were found by trying
 * the machines. The view has the same rule (tooSmallForAros in webviews/machine/main.js).
 */
function isTooSmallForAros({ model, cpu, chipRam, slowRam, fastRam }: Machine, emulator: string): boolean {
    if (slowRam !== '0' || fastRam !== '0') {
        return false;
    }
    switch (emulator) {
        case 'winuae':
            return chipRam === '512K' && cpu >= '68030';
        case 'fs-uae':
            return (chipRam === '512K' && cpu >= '68020') || (model === 'A600' && chipRam === '1M' && cpu >= '68030');
        default:
            return false;
    }
}

/**
 * Translates the "machine" property of a launch configuration to the options of its emulator.
 * The options already in the configuration have priority: when they choose a model or a configuration file, the
 * machine is not used.
 * @param config launch configuration, with its variables substituted
 * @returns the same configuration when it has no machine, otherwise a new one
 * @throws an error to show to the user when the machine is not valid
 */
export function applyMachine(config: vscode.DebugConfiguration): vscode.DebugConfiguration {
    if (config.machine === undefined || config.request === 'attach') {
        return config;
    }
    const machine = resolveMachine(config.machine);
    const resolved = { ...config };
    delete resolved.machine;
    if (choosesWholeMachine(config)) {
        return resolved;
    }
    const userArgs: string[] = config.emulatorArgs ?? [];
    const emulator = emulatorTypeOf(config);
    if (!machine.kickstart && !machineOverrides(config).length) {
        if (emulator === 'winuae' && machine.model === 'CD32') {
            throw new Error(
                "The WinUAE of the extension cannot start a CD32 with its free ROM (AROS): set the 'kickstart' of the 'machine' " +
                'to a Kickstart 3.1 ROM, or use another emulator.'
            );
        }
        if (isTooSmallForAros(machine, emulator)) {
            throw new Error(
                `The free ROM (AROS) of this emulator does not have enough memory to start this ${machine.model} with a ${machine.cpu}: ` +
                "add a 'fastRam' of '1M' or more to the 'machine', or set its 'kickstart' to a Kickstart ROM."
            );
        }
    }
    switch (emulator) {
        case 'copperline':
            resolved.copperlineOptions = { ...copperlineOptions(machine), ...config.copperlineOptions };
            // Its A3000 and A4000 have 4 MB of fast RAM on the motherboard: the fast RAM is the Zorro II one
            if ((machine.model === 'A3000' || machine.model === 'A4000') && !userArgs.includes('--motherboard')) {
                resolved.emulatorArgs = ['--motherboard', '0', ...userArgs];
            }
            break;
        case 'fs-uae': {
            // An option must not be given twice
            const isSet = (arg: string) => userArgs.some((a) => a.startsWith(arg.slice(0, arg.indexOf('=') + 1)));
            resolved.emulatorArgs = [...fsUaeArgs(machine).filter((arg) => !isSet(arg)), ...userArgs];
            break;
        }
        default:
            // The last option given wins
            resolved.emulatorArgs = [...uaeArgs(machine), ...userArgs];
    }
    return resolved;
}

function emulatorArgsOf(config: vscode.DebugConfiguration): string[] {
    return Array.isArray(config.emulatorArgs) ? config.emulatorArgs.filter((a) => typeof a === 'string') : [];
}

/** Do the emulator options of a launch configuration choose a model, or a configuration file? */
function choosesWholeMachine(config: vscode.DebugConfiguration): boolean {
    const args = emulatorArgsOf(config);
    switch (emulatorTypeOf(config)) {
        case 'copperline':
            return config.copperlineOptions?.model !== undefined || config.copperlineOptions?.config !== undefined
                || args.some((arg) => COPPERLINE_WHOLE_MACHINE.test(arg));
        case 'fs-uae':
            return args.some((arg) => FS_UAE_WHOLE_MACHINE.test(arg));
        default:
            return args.some((arg) => UAE_WHOLE_MACHINE.test(arg));
    }
}

/**
 * Options of a launch configuration that choose the machine, and have priority over its "machine" property
 */
export function machineOverrides(config: vscode.DebugConfiguration): string[] {
    const args = emulatorArgsOf(config);
    switch (emulatorTypeOf(config)) {
        case 'copperline':
            return ['model', 'chipset', 'cpu', 'fpu', 'chip', 'slow', 'fast', 'ntsc', 'rom', 'config']
                .filter((key) => config.copperlineOptions?.[key] !== undefined)
                .concat(args.filter((arg) => COPPERLINE_WHOLE_MACHINE.test(arg)));
        case 'fs-uae':
            return args.filter((arg) => FS_UAE_MACHINE_OPTIONS.test(arg) || FS_UAE_WHOLE_MACHINE.test(arg));
        default:
            return args.filter((arg) => UAE_MACHINE_OPTIONS.test(arg) || UAE_WHOLE_MACHINE.test(arg) || arg === '-r');
    }
}

const VASM_CPU = /^-m(68\w+|cpu32|cf\w+|ac68080)$/;

/** Options of vasm for the CPU and FPU of a machine */
export function vasmCpuArgs(machine: Pick<Machine, 'cpu' | 'fpu'>): string[] {
    return machine.fpu && machine.cpu < '68040' ? [`-m${machine.cpu}`, '-m68882'] : [`-m${machine.cpu}`];
}

/** CPU vasm builds for, from its arguments: the most recent one given, 68000 by default */
export function vasmCpuOf(args: unknown): string {
    const cpus = (Array.isArray(args) ? args : [])
        .map((arg) => typeof arg === 'string' && VASM_CPU.test(arg) ? arg.slice(2) : undefined)
        .filter((cpu): cpu is string => cpu !== undefined && !/^6888[12]$|^68851$/.test(cpu));
    return cpus.length ? cpus[cpus.length - 1] : '68000';
}

/**
 * Arguments of vasm for the CPU and FPU of a machine
 * @returns the new arguments, or undefined when they already build for them
 */
export function vasmArgsFor(args: unknown, machine: Pick<Machine, 'cpu' | 'fpu'>): string[] | undefined {
    if (!Array.isArray(args)) {
        return undefined;
    }
    const wanted = vasmCpuArgs(machine);
    const isCpu = (arg: unknown) => typeof arg === 'string' && VASM_CPU.test(arg);
    const index = args.findIndex(isCpu);
    if (index < 0 && wanted.length === 1 && wanted[0] === '-m68000') {
        // The default of vasm
        return undefined;
    }
    const others = args.filter((arg) => !isCpu(arg));
    others.splice(index < 0 ? 0 : Math.min(index, others.length), 0, ...wanted);
    return JSON.stringify(others) === JSON.stringify(args) ? undefined : others;
}
