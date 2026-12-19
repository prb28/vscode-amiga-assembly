import { CallNode, CodeReader, effectiveAddress, TracedSample } from './callStacks';
import { Sample } from './profileFile';

/** What the CPU waits for: the end of a blit, or anything else (vertical blank, interrupt, mouse...) */
export type WaitKind = 'blitter' | 'idle';

/** Bytes of the longest loop of a wait */
const MAX_LOOP_SIZE = 32;
const STOP = 0x4e72;
/** d0-a7 */
const ADDRESS_AND_DATA_REGISTERS = 16;
const CUSTOM = 0xdff000;
const CUSTOM_END = CUSTOM + 0x200;
const DMACONR = CUSTOM + 2;
const CIA = 0xbf0000;
const CIA_END = 0xc00000;

interface MemoryRead {
    mode: number;
    register: number;
    /** Address of the extension words */
    extension: number;
    size: number;
}

interface Instruction {
    length: number;
    branch?: boolean;
    read?: MemoryRead;
}

/** Size of the extension words of an operand, undefined if it does not exist */
function extensionSize(mode: number, register: number, size: number): number | undefined {
    if (mode < 5) {
        return 0;
    }
    return mode < 7 ? 2 : [2, 4, 2, 2, Math.max(size, 2)][register];
}

/**
 * Decodes the instructions that a wait can be made of: they read the memory, and only write in registers
 * @returns undefined for any other instruction
 */
function decode(pc: number, readWord: CodeReader): Instruction | undefined {
    const opcode = readWord(pc);
    if (opcode === undefined) {
        return undefined;
    }
    const mode = (opcode >> 3) & 7;
    const register = opcode & 7;
    const operationMode = (opcode >> 6) & 7;
    const size = [1, 2, 4, 0][(opcode >> 6) & 3];
    const operand = (operandSize: number, immediate = 0): Instruction | undefined => {
        const extension = extensionSize(mode, register, operandSize);
        if (extension === undefined) {
            return undefined;
        }
        const inMemory = mode >= 2 && !(mode === 7 && register === 4);
        return {
            length: 2 + immediate + extension,
            read: inMemory ? { mode, register, extension: pc + 2 + immediate, size: operandSize } : undefined,
        };
    };
    const simple: Instruction = { length: 2 };

    switch (opcode >> 12) {
        case 0x0: {
            if (opcode & 0x100) {
                return mode !== 1 && operationMode === 4 ? operand(1) : undefined; // BTST Dn
            }
            const operation = (opcode >> 8) & 15;
            if (operation === 8) {
                return size === 1 ? operand(1, 2) : undefined; // BTST #
            }
            if (!size || operation === 14) {
                return undefined;
            }
            // CMPI, or ORI, ANDI, SUBI, ADDI, EORI to a register
            return operation === 12 || mode === 0 ? operand(size, Math.max(size, 2)) : undefined;
        }
        case 0x1:
        case 0x2:
        case 0x3:
            return operationMode <= 1 ? operand([0, 1, 4, 2][opcode >> 12]) : undefined; // MOVE to a register
        case 0x4:
            if (opcode === 0x4e71 || (opcode & 0xfff8) === 0x4840 || (opcode & 0xffb8) === 0x4880) {
                return simple; // NOP, SWAP, EXT
            }
            if ((opcode & 0xff00) === 0x4a00) {
                return size ? operand(size) : undefined; // TST
            }
            if (operationMode === 7 && mode >= 2) {
                const lea = operand(4);
                return lea && { length: lea.length };
            }
            return undefined;
        case 0x5:
            if (size) {
                return mode <= 1 ? simple : undefined; // ADDQ, SUBQ
            }
            return mode === 1 ? { length: 4, branch: true } : undefined; // DBcc
        case 0x6: {
            if (((opcode >> 8) & 15) === 1) {
                return undefined; // BSR
            }
            const displacement = opcode & 0xff;
            return { length: displacement === 0 ? 4 : displacement === 0xff ? 6 : 2, branch: true };
        }
        case 0x7:
            return simple; // MOVEQ
        case 0x8:
        case 0xc:
            return operationMode <= 2 ? operand(size) : undefined; // OR, AND
        case 0x9:
        case 0xb:
        case 0xd: // SUB, CMP, ADD
            if (operationMode <= 2) {
                return operand(size);
            }
            return size ? undefined : operand(operationMode === 3 ? 2 : 4);
        case 0xe:
            return size ? simple : undefined; // shift of a register
    }
    return undefined;
}

/** Instructions of a loop that could be a wait, undefined if it does something else */
function decodeLoop(start: number, end: number, readWord: CodeReader): Instruction[] | undefined {
    const instructions: Instruction[] = [];
    let pc = start;
    while (pc <= end) {
        const instruction = decode(pc, readWord);
        if (!instruction) {
            return undefined;
        }
        instructions.push(instruction);
        pc += instruction.length;
    }
    const last = instructions[instructions.length - 1];
    return last.branch && pc - last.length === end ? instructions : undefined;
}

function sameRegisters(a: Sample, b: Sample): boolean {
    for (let i = 0; i < ADDRESS_AND_DATA_REGISTERS; i++) {
        if (a.registers[i] !== b.registers[i]) {
            return false;
        }
    }
    return true;
}

/** @param index First instruction of a new turn of the loop */
function waitKind(loop: Instruction[], samples: Sample[], index: number, readWord: CodeReader): WaitKind | undefined {
    const head = samples[index];
    let hardware = false;
    for (const { read } of loop) {
        const address = read && effectiveAddress(read.mode, read.register, read.extension, head.registers, readWord);
        if (!read || address === undefined) {
            continue;
        }
        const bus = address & 0xffffff;
        if (bus < DMACONR + 2 && bus + read.size > DMACONR) {
            return 'blitter';
        }
        hardware ||= (bus >= CUSTOM && bus < CUSTOM_END) || (bus >= CIA && bus < CIA_END);
    }
    if (hardware) {
        return 'idle';
    }
    for (let i = index - 1; i >= Math.max(0, index - loop.length); i--) {
        if (samples[i].pc === head.pc) {
            return sameRegisters(samples[i], head) ? 'idle' : undefined;
        }
    }
    return undefined;
}

/**
 * Finds the instructions executed only to wait.
 *
 * A wait is a short loop that writes nothing in memory, and that reads a hardware register or always finds the same
 * thing: none of its registers changes from one turn to the next. This does not depend on the names used by the
 * program, and a loop that computes something or a delay loop is not a wait.
 * @param traces Frames, in order
 */
export function findWaits(traces: TracedSample[][], readWord: CodeReader): Map<Sample, WaitKind> {
    const waits = new Map<Sample, WaitKind>();
    // An interrupt can cut a wait: the instructions are followed routine by routine
    const routines = new Map<CallNode, Sample[]>();
    for (const trace of traces) {
        for (const { sample, node } of trace) {
            if (sample.irq) {
                continue;
            }
            if (sample.pc !== undefined && readWord(sample.pc) === STOP) {
                waits.set(sample, 'idle');
            }
            const samples = routines.get(node);
            if (samples) {
                samples.push(sample);
            } else {
                routines.set(node, [sample]);
            }
        }
    }
    const loops = new Map<number, Instruction[] | undefined>();
    const loopAt = (start: number, end: number) => {
        const key = start * MAX_LOOP_SIZE + (end - start) / 2;
        if (!loops.has(key)) {
            loops.set(key, decodeLoop(start, end, readWord));
        }
        return loops.get(key);
    };
    for (const samples of routines.values()) {
        let done = 0;
        for (let i = 1; i < samples.length; i++) {
            const start = samples[i].pc;
            const end = samples[i - 1].pc;
            if (start === undefined || end === undefined || start > end || end - start > MAX_LOOP_SIZE) {
                continue;
            }
            const loop = loopAt(start, end);
            const kind = loop && waitKind(loop, samples, i, readWord);
            if (!kind) {
                continue;
            }
            const inLoop = ({ pc }: Sample) => pc !== undefined && pc >= start && pc <= end;
            let first = i - 1;
            while (first > done && inLoop(samples[first - 1])) {
                first--;
            }
            while (i < samples.length && inLoop(samples[i])) {
                i++;
            }
            for (let j = first; j < i; j++) {
                waits.set(samples[j], kind);
            }
            done = i;
        }
    }
    return waits;
}
