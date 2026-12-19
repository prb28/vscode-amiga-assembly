import { CapturedFrame, isCodeFetch, Sample } from './profileFile';

/** Range of the search of the position of the first sample in the DMA records, in CPU cycles */
const MAX_OFFSET = 64;
/** Number of samples used to check a position */
const CHECKED_SAMPLES = 400;
/** The PCs found must be those known for nearly all the samples, or none is used */
const MIN_SUCCESS_RATE = 0.95;
/** Below this number of known PCs, the method cannot be checked */
const MIN_CHECKED_SAMPLES = 20;

/**
 * The emulators only give the PC of the instructions of the first hunk and of the ROM. The other ones are found with the
 * DMA records: the last word that a 68000 reads before an instruction is the second one of this instruction
 * (prefetch), so the PC is the address of this read - 2.
 *
 * It only works with a cycle exact emulation, for code in chip or slow memory: the result is checked on the PCs known.
 * @returns true if the missing PCs have been searched
 */
export function recoverMissingPcs(frame: CapturedFrame): boolean {
    const { samples, dmaRecords } = frame;
    if (!samples.some((s) => s.pc === undefined && !s.irq)) {
        return true;
    }
    const starts = new Array<number>(samples.length);
    let total = 0;
    samples.forEach((s, i) => {
        starts[i] = total;
        total += s.cycles;
    });

    /** PC of a sample, from the reads of the previous one */
    const findPc = (index: number, offset: number): number | undefined => {
        // A DMA cycle is 2 CPU cycles
        const first = (starts[index - 1] + offset) >> 1;
        for (let i = ((starts[index] + offset) >> 1) - 1; i >= Math.max(first, 0); i--) {
            const record = dmaRecords[i];
            if (isCodeFetch(record)) {
                return (record.addr as number) - 2;
            }
        }
        return undefined;
    };

    const known: number[] = [];
    for (let i = 1; i < samples.length; i++) {
        if (samples[i].pc !== undefined && isInRam(samples[i]) && !samples[i - 1].irq) {
            known.push(i);
        }
    }
    if (known.length < MIN_CHECKED_SAMPLES) {
        return false;
    }
    // Spread over the frame: the position must be the same from its beginning to its end
    const step = Math.max(1, Math.floor(known.length / CHECKED_SAMPLES));
    const checked = known.filter((_, i) => i % step === 0);
    let best = { offset: 0, rate: 0 };
    for (let distance = 0; distance <= MAX_OFFSET; distance += 2) {
        for (const offset of distance ? [distance, -distance] : [0]) {
            const rate = checked.filter((i) => findPc(i, offset) === samples[i].pc).length / checked.length;
            if (rate > best.rate) {
                best = { offset, rate };
            }
        }
    }
    if (best.rate < MIN_SUCCESS_RATE) {
        return false;
    }
    for (let i = 1; i < samples.length; i++) {
        if (samples[i].pc === undefined && !samples[i].irq) {
            samples[i].pc = findPc(i, best.offset);
        }
    }
    return true;
}

function isInRam(sample: Sample): boolean {
    return (sample.pc as number) < 0xf80000;
}
