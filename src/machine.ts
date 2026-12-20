import * as fs from 'fs';
import * as vscode from 'vscode';

/** Slow RAM of the machine (trapdoor expansion, at $C00000) */
export type SlowRam = '0' | '512K';

/**
 * Amiga to emulate: the "machine" property of a launch configuration.
 * The same property works with all the emulators.
 */
export interface MachineConfiguration {
    /** Only the A500 with the original chipset (OCS), PAL */
    model?: string;
    slowRam?: SlowRam;
    /** Path of a Kickstart ROM. When it is not set: the free AROS ROM, or a Kickstart that the official WinUAE knows */
    kickstart?: string;
}

export const DEFAULT_MODEL = 'A500';
export const DEFAULT_SLOW_RAM: SlowRam = '512K';

/** Emulator options that choose the machine: in emulatorArgs, they have priority over the "machine" property */
const UAE_MACHINE_OPTIONS = /^(quickstart|chipset|chipset_compatible|chipmem_size|bogomem_size|cpu_model|cpu_type|kickstart_rom_file)=/;
const FS_UAE_MACHINE_OPTIONS = /^--(amiga_model|chip_memory|slow_memory|fast_memory|cpu|kickstart_file)=/;

/** Emulator used when the launch configuration has none: see uae-dap */
function emulatorTypeOf(config: vscode.DebugConfiguration): string {
    return config.emulatorType ?? (process.platform === 'win32' ? 'winuae' : 'fs-uae');
}

/**
 * Checks the "machine" property
 * @throws an error to show to the user
 */
function checkMachine(machine: unknown): MachineConfiguration {
    if (typeof machine !== 'object' || machine === null || Array.isArray(machine)) {
        throw new Error("'machine' must be an object, for example { \"model\": \"A500\", \"slowRam\": \"512K\" }.");
    }
    const { model, slowRam, kickstart } = machine as MachineConfiguration;
    if (model !== undefined && model !== DEFAULT_MODEL) {
        throw new Error(
            `The machine model '${model}' is not supported: only '${DEFAULT_MODEL}' is. ` +
            "For another Amiga, remove 'machine' and set the options of the emulator in 'emulatorArgs' (or 'copperlineOptions')."
        );
    }
    if (slowRam !== undefined && slowRam !== '0' && slowRam !== '512K') {
        throw new Error(`The slow RAM of the machine must be '0' or '512K', not '${slowRam}'.`);
    }
    if (kickstart !== undefined && (typeof kickstart !== 'string' || !fs.existsSync(kickstart))) {
        throw new Error(
            `Kickstart ROM not found: '${kickstart}'. Change 'kickstart' in the 'machine' of your launch configuration, ` +
            'or remove it to use the default ROM of the emulator.'
        );
    }
    return { model: DEFAULT_MODEL, slowRam: slowRam ?? DEFAULT_SLOW_RAM, kickstart: kickstart || undefined };
}

/**
 * Options of the emulator for a machine.
 * The quickstart configurations 0 and 3 of the UAE emulators are the A500 with an OCS Agnus, with and without
 * 512 KB of slow RAM (the configuration 1, often seen in examples, has an ECS Agnus).
 */
function uaeArgs({ slowRam, kickstart }: MachineConfiguration): string[] {
    const args = ['-s', `quickstart=a500,${slowRam === '0' ? 3 : 0}`];
    if (kickstart) {
        args.push('-s', `kickstart_rom_file=${kickstart}`);
    }
    return args;
}

function fsUaeArgs({ slowRam, kickstart }: MachineConfiguration): string[] {
    const args = [`--amiga_model=${slowRam === '0' ? 'A500/512K' : 'A500'}`];
    if (kickstart) {
        args.push(`--kickstart_file=${kickstart}`);
    }
    return args;
}

function copperlineOptions({ slowRam, kickstart }: MachineConfiguration): Record<string, string> {
    const options: Record<string, string> = { model: 'A500OCS', chip: '512K', slow: slowRam ?? DEFAULT_SLOW_RAM };
    if (kickstart) {
        options.rom = kickstart;
    }
    return options;
}

/**
 * Translates the "machine" property of a launch configuration to the options of its emulator.
 * The options already in the configuration have priority.
 * @param config launch configuration, with its variables substituted
 * @returns the same configuration when it has no machine, otherwise a new one
 * @throws an error to show to the user when the machine is not valid
 */
export function applyMachine(config: vscode.DebugConfiguration): vscode.DebugConfiguration {
    if (config.machine === undefined || config.request === 'attach') {
        return config;
    }
    const machine = checkMachine(config.machine);
    const resolved = { ...config };
    delete resolved.machine;
    const userArgs: string[] = config.emulatorArgs ?? [];
    switch (emulatorTypeOf(config)) {
        case 'copperline':
            resolved.copperlineOptions = { ...copperlineOptions(machine), ...config.copperlineOptions };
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

/**
 * Options of a launch configuration that choose the machine, and have priority over its "machine" property
 */
export function machineOverrides(config: vscode.DebugConfiguration): string[] {
    if (emulatorTypeOf(config) === 'copperline') {
        return ['model', 'chipset', 'cpu', 'chip', 'slow', 'fast', 'rom', 'config']
            .filter((key) => config.copperlineOptions?.[key] !== undefined);
    }
    const args = Array.isArray(config.emulatorArgs) ? config.emulatorArgs.filter((a) => typeof a === 'string') : [];
    const options = emulatorTypeOf(config) === 'fs-uae' ? FS_UAE_MACHINE_OPTIONS : UAE_MACHINE_OPTIONS;
    return args.filter((arg) => options.test(arg) || arg === '-r');
}

/**
 * Arguments of vasm for the CPU of the machine, a 68000
 * @returns the new arguments, or undefined when they already build for a 68000
 */
export function vasmArgsFor68000(args: unknown): string[] | undefined {
    if (!Array.isArray(args)) {
        return undefined;
    }
    const isOtherCpu = (arg: unknown) => typeof arg === 'string' && /^-m(?!68000$)(68\w+|cpu32|cf\w+|ac68080)$/.test(arg);
    const index = args.findIndex(isOtherCpu);
    if (index < 0) {
        return undefined;
    }
    const others = args.filter((arg) => !isOtherCpu(arg) && arg !== '-m68000');
    others.splice(Math.min(index, others.length), 0, '-m68000');
    return others;
}
