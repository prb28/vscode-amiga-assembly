import { Sample } from './profileFile';

/** Reads a word of code, undefined when the memory is not known */
export type CodeReader = (address: number) => number | undefined;

/** A routine being executed */
export interface CallNode {
    /** Can be found later: when the routine returns, if it was called before the beginning of the capture */
    parent?: CallNode;
    /** Address of the call in the parent */
    callSite?: number;
    /** Address of the routine, undefined if its call has not been seen */
    entry?: number;
    /** Address of the stack where the return address is, undefined if the call has not been seen */
    returnSp?: number;
}

export interface TracedSample {
    sample: Sample;
    node: CallNode;
}

/** Code executed with its own stack of calls: an interrupt does not belong to the routine that it interrupts */
interface Context {
    supervisor: boolean;
    interruptLevel: number;
    /** Stack pointer at the beginning of the context */
    entrySp: number;
    node: CallNode;
    last?: Sample;
}

const RTS = 0x4e75;
const A0 = 8;
/** An user stack further than this is the one of another task */
const SAME_STACK_DISTANCE = 1024;
const MAX_PARKED_CONTEXTS = 16;

const signExtend16 = (value: number) => (value << 16) >> 16;
const signExtend8 = (value: number) => (value << 24) >> 24;

function isCall(opcode: number | undefined): opcode is number {
    return opcode !== undefined && ((opcode & 0xff00) === 0x6100 || (opcode & 0xffc0) === 0x4e80);
}

/**
 * Address of the routine called by a BSR or a JSR, undefined if it is not known
 */
export function callTarget(pc: number, registers: ArrayLike<number>, readWord: CodeReader): number | undefined {
    const opcode = readWord(pc);
    if (!isCall(opcode)) {
        return undefined;
    }
    const extension = readWord(pc + 2);
    if ((opcode & 0xff00) === 0x6100) {
        const displacement = opcode & 0xff;
        if (displacement === 0) {
            return extension === undefined ? undefined : pc + 2 + signExtend16(extension);
        }
        if (displacement !== 0xff) {
            return pc + 2 + signExtend8(displacement);
        }
    }
    if ((opcode & 0xff00) === 0x6100) {
        const low = readWord(pc + 4);
        return extension === undefined || low === undefined ? undefined : (pc + 2 + ((extension << 16) | low)) >>> 0;
    }
    return effectiveAddress((opcode >> 3) & 7, opcode & 7, pc + 2, registers, readWord);
}

/**
 * Address of an operand in memory, undefined if it is not known
 * @param extensionAddress Address of the extension words of the operand
 * @param registers Registers before the instruction
 */
export function effectiveAddress(
    mode: number,
    register: number,
    extensionAddress: number,
    registers: ArrayLike<number>,
    readWord: CodeReader
): number | undefined {
    const base = registers[A0 + register];
    if (mode >= 2 && mode <= 4) {
        return base;
    }
    const extension = readWord(extensionAddress);
    if (extension === undefined) {
        return undefined;
    }
    /** (d8,base,Xn): only the format of the 68000 */
    const indexed = (address: number) => {
        if (extension & 0x100) {
            return undefined;
        }
        const index = registers[(extension >> 12) & 15];
        return (address + signExtend8(extension & 0xff) + (extension & 0x800 ? index : signExtend16(index))) >>> 0;
    };
    switch (mode) {
        case 5:
            return (base + signExtend16(extension)) >>> 0;
        case 6:
            return indexed(base);
        case 7:
            switch (register) {
                case 0:
                    return signExtend16(extension) >>> 0;
                case 1: {
                    const low = readWord(extensionAddress + 2);
                    return low === undefined ? undefined : ((extension << 16) | low) >>> 0;
                }
                case 2:
                    return extensionAddress + signExtend16(extension);
                case 3:
                    return indexed(extensionAddress);
            }
    }
    return undefined;
}

/**
 * Finds the stack of calls of each instruction.
 *
 * Assembly code has no unwind information, and its routines use the stack as they want. But all the executed
 * instructions are known, with their registers: the calls and the returns are followed from one to the next.
 */
export class CallStackTracer {
    private contexts: Context[] = [];
    /** User contexts of the tasks that are not running */
    private parked: Context[] = [];

    constructor(private readonly readWord: CodeReader) {}

    /** The samples of the successive frames must be given in order */
    trace(samples: Sample[]): TracedSample[] {
        return samples.map((sample) => ({ sample, node: this.next(sample) }));
    }

    private next(sample: Sample): CallNode {
        const context = this.selectContext(sample);
        if (sample.irq) {
            // Not an instruction: the registers are those of the next one
            return context.node;
        }
        const last = context.last;
        context.last = sample;
        if (last) {
            this.follow(context, last, sample);
        }
        return context.node;
    }

    private selectContext(sample: Sample): Context {
        const supervisor = (sample.sr & 0x2000) !== 0;
        const interruptLevel = (sample.sr >> 8) & 7;
        const create = (): Context => ({ supervisor, interruptLevel, entrySp: sample.sp, node: {} });
        let current = this.contexts[this.contexts.length - 1];
        if (!current) {
            current = create();
            this.contexts.push(current);
            return current;
        }
        if (supervisor !== current.supervisor) {
            if (supervisor) {
                current = create();
                this.contexts.push(current);
                return current;
            }
            return this.returnToUser(sample, create);
        }
        if (supervisor) {
            const lastSp = current.last?.sp ?? current.entrySp;
            if (interruptLevel > current.interruptLevel && sample.sp <= lastSp - 6) {
                current = create();
                this.contexts.push(current);
                return current;
            }
            const previous = this.contexts[this.contexts.length - 2];
            if (
                previous?.supervisor &&
                interruptLevel < current.interruptLevel &&
                interruptLevel <= previous.interruptLevel &&
                sample.sp >= current.entrySp + 6
            ) {
                this.contexts.pop();
                current = previous;
            }
        }
        current.interruptLevel = interruptLevel;
        return current;
    }

    /** The user code after an interrupt can be another task */
    private returnToUser(sample: Sample, create: () => Context): Context {
        this.parked.push(...this.contexts.filter((c) => !c.supervisor));
        const distance = (c: Context) => Math.abs((c.last?.sp ?? c.entrySp) - sample.sp);
        this.parked.sort((a, b) => distance(a) - distance(b));
        const found = this.parked[0] && distance(this.parked[0]) <= SAME_STACK_DISTANCE ? this.parked.shift() : undefined;
        this.parked.length = Math.min(this.parked.length, MAX_PARKED_CONTEXTS);
        const context = found ?? create();
        this.contexts = [context];
        return context;
    }

    private follow(context: Context, last: Sample, sample: Sample): void {
        const opcode = last.pc === undefined ? undefined : this.readWord(last.pc);
        if (isCall(opcode) && sample.sp === last.sp - 4) {
            context.node = {
                parent: context.node,
                callSite: last.pc,
                entry: callTarget(last.pc as number, last.registers, this.readWord) ?? sample.pc,
                returnSp: sample.sp,
            };
            return;
        }
        while (context.node.returnSp !== undefined && context.node.parent && sample.sp > context.node.returnSp) {
            context.node = context.node.parent;
            if (context.node.returnSp === undefined) {
                return;
            }
        }
        if (context.node.returnSp === undefined && opcode === RTS && sample.sp === last.sp + 4) {
            // Return of a routine called before the capture: its caller is now known
            const caller: CallNode = {};
            context.node.parent = caller;
            context.node.callSite = sample.pc === undefined ? undefined : sample.pc - 2;
            context.node = caller;
        } else if (opcode !== undefined && (opcode & 0xffc0) === 0x4ec0 && context.node.entry !== undefined) {
            // JMP: another routine, that returns to the same caller
            context.node = { ...context.node, entry: sample.pc ?? context.node.entry };
        }
    }
}
