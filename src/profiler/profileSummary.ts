import { WaitKind } from './waits';

/** Names of the waits in the call tree: they are shown as routines called by the code that waits */
export const WAIT_NAMES: Record<WaitKind, string> = { blitter: '[Blitter wait]', idle: '[Idle]' };

export interface RoutineSummary {
    name: string;
    file: string;
    /** 1-based */
    line: number;
    /** Cycles of its own instructions, without its waits */
    self: number;
    /** Cycles spent waiting for the blitter in its own instructions */
    blitterWait: number;
    /** With the routines called */
    total: number;
}

export interface LineSummary {
    routine: string;
    file: string;
    /** 1-based */
    line: number;
    /** Content of the line, undefined if the source file has not been found */
    text?: string;
    cycles: number;
    hits: number;
}

/** Use of the CPU */
export interface CpuUse {
    work: number;
    blitterWait: number;
    idle: number;
}

/** Costs of a whole capture, in cycles */
export interface ProfileSummary {
    frames: number;
    cpu: CpuUse;
    routines: RoutineSummary[];
    /** Without the idle loops */
    lines: LineSummary[];
}

type RoutineCosts = Pick<RoutineSummary, 'self' | 'blitterWait' | 'total'>;
type LineCosts = Pick<LineSummary, 'cycles' | 'hits'>;

/** The costs are undefined when the code was not executed */
export interface RoutineChange {
    name: string;
    file: string;
    line: number;
    before?: RoutineCosts;
    after?: RoutineCosts;
}

export interface LineChange {
    routine: string;
    file: string;
    line: number;
    text: string;
    before?: LineCosts;
    after?: LineCosts;
}

/** Difference of two profiles. The costs are the average of their frames: the captures can have a different length */
export interface ProfileComparison {
    frames: { before: number; after: number };
    cpu: { before: CpuUse; after: CpuUse };
    /** The biggest changes first */
    routines: RoutineChange[];
    lines: LineChange[];
}

/** In cycles */
const MIN_CHANGE = 40;
const MIN_CHANGE_RATIO = 0.01;
const MAX_LINES = 100;

/** Is it more than noise? The DMA and the interrupts make the costs vary a little from one frame to another */
export function isChange(before = 0, after = 0): boolean {
    return Math.abs(after - before) >= Math.max(MIN_CHANGE, MIN_CHANGE_RATIO * Math.max(before, after));
}

/** Pairs the elements that have the same key */
function pair<T>(before: Map<string, T>, after: Map<string, T>): [before: T | undefined, after: T | undefined][] {
    return [...new Set([...after.keys(), ...before.keys()])].map((key) => [before.get(key), after.get(key)]);
}

const fileName = (file: string) => file.replace(/^.*[\\/]/, '').toLowerCase();

const routinesByKey = ({ routines }: ProfileSummary) =>
    new Map(routines.map((routine) => [`${fileName(routine.file)}\n${routine.name}`, routine]));

/**
 * A line is found by its content: its number changes when the source is modified.
 * The lines with the same content in a routine are paired in their order.
 */
function linesByKey({ lines }: ProfileSummary): Map<string, LineSummary> {
    const keys = new Map<string, LineSummary>();
    for (const line of [...lines].sort((a, b) => a.line - b.line)) {
        const content = line.text?.replace(/;.*$/, '').trim().replace(/\s+/g, ' ') ?? `#${line.line}`;
        const key = `${fileName(line.file)}\n${line.routine}\n${content}`;
        let index = 0;
        while (keys.has(`${key}\n${index}`)) {
            index++;
        }
        keys.set(`${key}\n${index}`, line);
    }
    return keys;
}

export function compareProfiles(before: ProfileSummary, after: ProfileSummary): ProfileComparison {
    const cpuUse = ({ cpu, frames }: ProfileSummary): CpuUse => ({
        work: cpu.work / frames,
        blitterWait: cpu.blitterWait / frames,
        idle: cpu.idle / frames,
    });
    const routineCosts = (routine: RoutineSummary | undefined, { frames }: ProfileSummary): RoutineCosts | undefined =>
        routine && {
            self: routine.self / frames,
            blitterWait: routine.blitterWait / frames,
            total: routine.total / frames,
        };
    const lineCosts = (line: LineSummary | undefined, { frames }: ProfileSummary): LineCosts | undefined =>
        line && { cycles: line.cycles / frames, hits: line.hits / frames };

    const routineChange = (change: RoutineChange) =>
        Math.abs((change.after?.self ?? 0) - (change.before?.self ?? 0)) +
        Math.abs((change.after?.blitterWait ?? 0) - (change.before?.blitterWait ?? 0));
    const routines = pair(routinesByKey(before), routinesByKey(after))
        .map(([old, current]): RoutineChange => {
            const { name, file, line } = (current ?? old) as RoutineSummary;
            return { name, file, line, before: routineCosts(old, before), after: routineCosts(current, after) };
        })
        .sort((a, b) => routineChange(b) - routineChange(a));

    const lineChange = (change: LineChange) =>
        Math.abs((change.after?.cycles ?? 0) - (change.before?.cycles ?? 0));
    const lines = pair(linesByKey(before), linesByKey(after))
        .map(([old, current]): LineChange => {
            const { routine, file, line, text } = (current ?? old) as LineSummary;
            return {
                routine,
                file,
                line,
                text: text?.trim() ?? '',
                before: lineCosts(old, before),
                after: lineCosts(current, after),
            };
        })
        .filter(({ before: b, after: a }) => isChange(b?.cycles, a?.cycles))
        .sort((a, b) => lineChange(b) - lineChange(a))
        .slice(0, MAX_LINES);

    return {
        frames: { before: before.frames, after: after.frames },
        cpu: { before: cpuUse(before), after: cpuUse(after) },
        routines,
        lines,
    };
}
