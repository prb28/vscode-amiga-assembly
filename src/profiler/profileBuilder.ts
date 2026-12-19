import * as fs from 'fs';
import { CallNode, CallStackTracer, TracedSample } from './callStacks';
import { recoverMissingPcs } from './pcRecovery';
import { CapturedFrame, KICKSTART_START, ProfileFile, Sample } from './profileFile';
import { LineSummary, ProfileSummary, RoutineSummary, WAIT_NAMES } from './profileSummary';
import { ProgramSymbols } from './programSymbols';
import { findWaits, WaitKind } from './waits';

const UNKNOWN_PC = 0xffffffff;
/** Bytes of the longest instruction of a 68000 */
const MAX_INSTRUCTION_SIZE = 10;
const MAX_DEPTH = 64;

/** A range of code, disassembled by the viewer */
export interface CodeRange {
    address: number;
    /** base64 */
    bytes: string;
    /** Only the instructions at these addresses are code (ROM). By default: all the range */
    only?: number[];
}

/** Cost of a source line during a frame */
export interface LineCost {
    file: string;
    /** 1-based */
    line: number;
    cycles: number;
    /** Number of instructions executed */
    hits: number;
    /** Cycles spent to wait, and what for */
    waitCycles?: number;
    wait?: WaitKind;
}

interface ProfileCallFrame {
    scriptId: string;
    functionName: string;
    url: string;
    lineNumber: number;
    columnNumber: number;
}

interface ProfileNode {
    id: number;
    callFrame: ProfileCallFrame;
    hitCount: number;
    children: number[];
    locationId: number;
    positionTicks: never[];
}

/** A frame, in the format of the viewer: see ICpuProfileRaw in viewer/client/types.ts */
export interface FrameProfile {
    nodes: ProfileNode[];
    startTime: number;
    endTime: number;
    samples: number[];
    timeDeltas: number[];
    screenshot?: string;
    $amiga: Pick<CapturedFrame, 'chipsetFlags' | 'customRegs' | 'agaColors' | 'dmaRecords' | 'gfxResources' | 'idleCycles'> & {
        uniqueCallFrames: never[];
        callFrames: never[];
        /** PC, cycles */
        pcTrace: number[];
        registerTrace: number[];
        lineCosts: LineCost[];
        /** Cycles spent to wait: the others are work */
        waits: Record<WaitKind, number>;
    };
    /** Only in the first frame */
    $base?: object;
}

interface Routine {
    name: string;
    file: string;
    line: number;
}

const OUTSIDE: Routine = { name: '[External]', file: '', line: 0 };
const KICKSTART: Routine = { name: '[Kickstart]', file: '', line: 0 };
const INTERRUPT: Routine = { name: '[IRQ]', file: '', line: 0 };
const WAITS: Record<WaitKind, Routine> = {
    blitter: { name: WAIT_NAMES.blitter, file: '', line: 0 },
    idle: { name: WAIT_NAMES.idle, file: '', line: 0 },
};

/**
 * Builds the profile shown by the viewer from a capture of the emulator
 */
export class ProfileBuilder {
    private readonly routines = new Map<string, Routine>();
    private readonly code = new Map<number, Buffer>();
    private waits = new Map<Sample, WaitKind>();
    /** Costs in all the frames, by line and routine: the lines of a macro are used by several routines */
    private readonly allLines = new Map<string, LineSummary>();

    /**
     * @param file Capture
     * @param symbols Symbols of the program
     * @param fastCode Content of the segments that are not in the capture (fast memory), by address
     */
    constructor(
        private readonly file: ProfileFile,
        private readonly symbols: ProgramSymbols,
        fastCode: ReadonlyMap<number, Buffer> = new Map()
    ) {
        for (const { address, size, code } of symbols.segments) {
            const content = fastCode.get(address) ?? file.readMemory(address, size);
            if (code && content) {
                this.code.set(address, content);
            }
        }
    }

    build(): FrameProfile[] {
        const tracer = new CallStackTracer((address) => this.readWord(address));
        this.file.frames.forEach((frame) => recoverMissingPcs(frame));
        // The callers of a routine can be found in a later frame: all the frames are traced first
        const traces = this.file.frames.map((frame) => tracer.trace(frame.samples));
        this.waits = findWaits(traces, (address) => this.readWord(address));
        const profiles = this.file.frames.map((frame, i) => this.buildFrame(frame, traces[i]));
        if (profiles.length) {
            profiles[0].$base = this.buildBase();
        }
        return profiles;
    }

    private readWord(address: number): number | undefined {
        const segment = this.symbols.segmentAt(address);
        const content = segment && this.code.get(segment.address);
        if (segment && content && address + 2 <= segment.address + content.length) {
            return content.readUInt16BE(address - segment.address);
        }
        return this.file.readMemory(address, 2)?.readUInt16BE(0);
    }

    private buildFrame(frame: CapturedFrame, trace: TracedSample[]): FrameProfile {
        const root = this.createNode(1, { name: '(root)', file: '', line: -1 });
        const nodes = [root];
        const nodesByPath = new Map<string, ProfileNode>();
        const samples = [root.id];
        const timeDeltas: number[] = [];
        const pcTrace: number[] = [];
        const registerTrace: number[] = [];
        const lineCosts = new Map<string, LineCost>();
        const waits = { blitter: 0, idle: 0 };
        let time = 0;

        for (const { sample, node } of trace) {
            const wait = this.waits.get(sample);
            if (wait) {
                waits[wait] += sample.cycles;
            }
            pcTrace.push(sample.pc ?? UNKNOWN_PC, sample.cycles);
            registerTrace.push(...sample.registers);
            time += sample.cycles;
            if (sample.pc !== undefined) {
                this.addLineCost(lineCosts, sample.pc, sample.cycles, wait);
            }
            if (sample.cycles === 0) {
                continue;
            }
            let current = root;
            let key = '';
            const stack = this.stackOf(node, sample.pc, sample.irq);
            if (wait) {
                stack.push(WAITS[wait]);
            }
            for (const routine of stack) {
                key += `\n${routine.file}:${routine.name}`;
                let child = nodesByPath.get(key);
                if (!child) {
                    child = this.createNode(nodes.length + 1, routine);
                    nodes.push(child);
                    nodesByPath.set(key, child);
                    current.children.push(child.id);
                }
                current = child;
            }
            current.hitCount += sample.cycles;
            if (samples[samples.length - 1] === current.id) {
                timeDeltas[timeDeltas.length - 1] += sample.cycles;
            } else {
                samples.push(current.id);
                timeDeltas.push(sample.cycles);
            }
        }
        timeDeltas.push(0);

        return {
            nodes,
            startTime: 0,
            endTime: time,
            samples,
            timeDeltas,
            screenshot: frame.screenshot,
            $amiga: {
                chipsetFlags: frame.chipsetFlags,
                customRegs: frame.customRegs,
                agaColors: frame.agaColors,
                dmaRecords: frame.dmaRecords,
                gfxResources: frame.gfxResources,
                idleCycles: waits.idle,
                uniqueCallFrames: [],
                callFrames: [],
                pcTrace,
                registerTrace,
                lineCosts: [...lineCosts.values()],
                waits,
            },
        };
    }

    private createNode(id: number, routine: Routine): ProfileNode {
        return {
            id,
            callFrame: {
                scriptId: routine.file,
                functionName: routine.name,
                url: routine.file,
                lineNumber: routine.line,
                columnNumber: 0,
            },
            hitCount: 0,
            children: [],
            locationId: id - 1,
            positionTicks: [],
        };
    }

    private addLineCost(costs: Map<string, LineCost>, pc: number, cycles: number, wait?: WaitKind): void {
        const location = this.symbols.lineAt(pc);
        if (!location) {
            return;
        }
        const key = `${location.file}:${location.line}`;
        let cost = costs.get(key);
        if (!cost) {
            cost = { file: location.file, line: location.line, cycles: 0, hits: 0 };
            costs.set(key, cost);
        }
        cost.cycles += cycles;
        cost.hits++;
        if (wait) {
            cost.wait = wait;
            cost.waitCycles = (cost.waitCycles ?? 0) + cycles;
        }
        if (wait !== 'idle') {
            const routine = this.routineAt(pc).name;
            const routineKey = `${routine}:${key}`;
            let line = this.allLines.get(routineKey);
            if (!line) {
                line = { routine, file: location.file, line: location.line, cycles: 0, hits: 0 };
                this.allLines.set(routineKey, line);
            }
            line.cycles += cycles;
            line.hits++;
        }
    }

    /**
     * Costs of the whole capture
     * @param profiles Result of build()
     */
    summarize(profiles: FrameProfile[]): ProfileSummary {
        const routines = new Map<string, RoutineSummary>();
        const cpu = { work: 0, blitterWait: 0, idle: 0 };
        for (const { nodes, endTime, $amiga } of profiles) {
            cpu.blitterWait += $amiga.waits.blitter;
            cpu.idle += $amiga.waits.idle;
            cpu.work += endTime - $amiga.waits.blitter - $amiga.waits.idle;
            const visit = (node: ProfileNode, parents: RoutineSummary[]): number => {
                const { functionName: name, url: file, lineNumber: line } = node.callFrame;
                if (name === WAIT_NAMES.blitter) {
                    parents[parents.length - 1].blitterWait += node.hitCount;
                }
                if (name === WAIT_NAMES.blitter || name === WAIT_NAMES.idle) {
                    return node.hitCount;
                }
                const key = `${file}:${name}`;
                let routine = routines.get(key);
                if (!routine) {
                    routine = { name, file, line, self: 0, blitterWait: 0, total: 0 };
                    routines.set(key, routine);
                }
                const stack = [...parents, routine];
                const total = node.children.reduce((sum, id) => sum + visit(nodes[id - 1], stack), node.hitCount);
                routine.self += node.hitCount;
                // The calls of a recursive routine to itself are already in its total
                routine.total += parents.includes(routine) ? 0 : total;
                return total;
            };
            nodes[0].children.forEach((id) => visit(nodes[id - 1], []));
        }
        return { frames: profiles.length, cpu, routines: [...routines.values()], lines: this.linesWithText() };
    }

    private linesWithText(): LineSummary[] {
        const sources = new Map<string, string[]>();
        return [...this.allLines.values()].map((line) => {
            let source = sources.get(line.file);
            if (!source) {
                try {
                    source = fs.readFileSync(line.file, 'utf8').split(/\r?\n/);
                } catch {
                    source = []; // the program can come from another computer
                }
                sources.set(line.file, source);
            }
            return { ...line, text: source[line.line - 1] };
        });
    }

    /** Routines being executed, from the outermost */
    private stackOf(node: CallNode, pc: number | undefined, irq: boolean): Routine[] {
        const stack: Routine[] = [];
        const add = (routine: Routine) => {
            // The calls inside of the ROM are not known by name
            if (!(stack[0] === routine && (routine === KICKSTART || routine === OUTSIDE))) {
                stack.unshift(routine);
            }
        };
        if (irq) {
            add(INTERRUPT);
        }
        let address = pc;
        for (let current: CallNode | undefined = node; current && stack.length < MAX_DEPTH; current = current.parent) {
            if (!(irq && current === node)) {
                add(this.routineAt(this.isKnown(current.entry) ? current.entry : address));
            }
            address = current.callSite;
        }
        return stack;
    }

    private isKnown(address: number | undefined): address is number {
        return address !== undefined && this.symbols.segmentAt(address) !== undefined;
    }

    private routineAt(address: number | undefined): Routine {
        if (address === undefined) {
            return OUTSIDE;
        }
        if (address >= KICKSTART_START) {
            return KICKSTART;
        }
        const segment = this.symbols.segmentAt(address);
        if (!segment) {
            return OUTSIDE;
        }
        const symbol = this.symbols.symbolAt(address);
        // Without a symbol, the code belongs to the segment
        const name = symbol?.name ?? segment.name;
        const start = symbol?.address ?? segment.address;
        const key = `${start}:${name}`;
        let routine = this.routines.get(key);
        if (!routine) {
            const location = this.symbols.lineAt(start);
            routine = { name, file: location?.file ?? '', line: location?.line ?? 0 };
            this.routines.set(key, routine);
        }
        return routine;
    }

    private buildBase(): object {
        const { file, symbols } = this;
        const code: CodeRange[] = [...this.code].map(([address, content]) => ({
            address,
            bytes: content.toString('base64'),
        }));
        const romRange = this.executedRom();
        if (romRange) {
            code.push(romRange);
        }
        return {
            chipMem: file.chipMem.toString('base64'),
            bogoMem: file.slowMem.toString('base64'),
            objdump: '', // generated by the viewer from the code
            code,
            lines: symbols.lines.filter((l) => symbols.segmentAt(l.address)?.code),
            baseClock: file.baseClock,
            cpuCycleUnit: file.cpuCycleUnit,
            symbols: symbols.symbols.map(({ name, address, size, segment }) => ({
                name,
                base: segment.address,
                address: address - segment.address,
                size,
                section: segment.name,
            })),
            sections: symbols.segments.map(({ name, address, size }) => ({ name, address, size })),
            systemStackLower: file.systemStackLower,
            systemStackUpper: file.systemStackUpper,
            stackLower: file.stackLower,
            stackUpper: file.stackUpper,
        };
    }

    /** The instructions of the ROM that have been executed: the whole ROM would be too long to disassemble */
    private executedRom(): CodeRange | undefined {
        const addresses = new Set<number>();
        for (const { samples } of this.file.frames) {
            for (const { pc } of samples) {
                if (pc !== undefined && pc >= KICKSTART_START) {
                    addresses.add(pc);
                }
            }
        }
        const only = [...addresses].sort((a, b) => a - b);
        if (!only.length) {
            return undefined;
        }
        const address = only[0];
        const end = Math.min(only[only.length - 1] + MAX_INSTRUCTION_SIZE, 0x1000000);
        const content = this.file.readMemory(address, end - address);
        return content && { address, bytes: content.toString('base64'), only };
    }
}

/**
 * Files of a profile. The first one is opened by the viewer, that loads the next ones: a single file would be too big.
 * @param baseName Name of the files, without extension
 * @param summary Costs of the capture, to compare it with another one
 */
export function* profileFiles(
    profiles: FrameProfile[],
    baseName: string,
    summary?: ProfileSummary
): Generator<[name: string, content: string]> {
    const screenshots = profiles.map((p) => p.screenshot);
    const [firstFrame, ...others] = profiles.map((p) => ({ ...p, screenshot: undefined }));
    yield [
        `${baseName}.amigaprofile`,
        JSON.stringify({ $id: 'IAmigaProfileSplit', numFrames: profiles.length, summary, firstFrame, screenshots }),
    ];
    for (let i = 0; i < others.length; i++) {
        yield [`${baseName}_${String(i + 1).padStart(2, '0')}.amigaprofile`, JSON.stringify(others[i])];
    }
}
