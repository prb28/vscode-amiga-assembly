/**
 * Reader of the binary file written by the command `monitor profile <frames> "<unwind>" "<file>"` of the GDB server
 * of the emulators bundled with uae-dap (Bartman's server, in WinUAE and FS-UAE).
 */

/** DMA cycles of a PAL frame: the emulators always write a full grid */
export const DMA_HPOS = 227;
export const DMA_VPOS = 313;
/** d0-d7, a0-a7, sr */
export const REGISTER_COUNT = 17;
const A7 = 15;
const SR = 16;

/** Marks the cycles spent outside of the instructions: entry of an interrupt... */
const IRQ_MARKER = 0x7fffffff;
/** From this value, a word of the samples is a number of cycles (inverted) and not a PC */
const CYCLES_LIMIT = 0xffff0000;
export const KICKSTART_START = 0xf80000;
export const KICKSTART_END = 0x1000000;
const SLOW_MEMORY_START = 0xc00000;

const CUSTOM_REGISTERS_SIZE = 256 * 2 + 8;
const AGA_COLORS_SIZE = 256 * 4;
const RESOURCE_SIZE = 52;
/**
 * Offset of the common fields in a DMA record, for each size of record.
 * FS-UAE is based on a later WinUAE: its records begin with their position (12 bytes).
 */
const DMA_RECORD_OFFSETS: Record<number, number> = { 58: 0, 70: 12 };
/**
 * FS-UAE keeps 288 records per line, and writes them by rows of 256, but only the first 227 of each row: 29 of 256
 * are not in the file (about 10 % of a line), and it ends at line 278.
 */
const FS_UAE_LINE = 288;
const FS_UAE_ROW = 256;
const NO_REGISTER = 0xffff;
const DMA_TYPE_CPU = 2;

/** Format of the viewer: see DmaRecord in viewer/backend/profile_types.ts */
export interface DmaRecord {
    reg?: number;
    dat?: number;
    datHi?: number;
    size?: number;
    addr?: number;
    evt?: number;
    type?: number;
    extra?: number;
    intlev?: number;
    /** Not in the file of the emulator: nobody knows who used the bus */
    missing?: boolean;
}

export interface GfxResource {
    address: number;
    size: number;
    name: string;
    type: number;
    flags: number;
    bitmap?: { width: number; height: number; numPlanes: number };
    palette?: { numEntries: number };
}

/** One instruction executed by the CPU */
export interface Sample {
    /** Absolute address. Undefined when the emulator does not give it: code out of the first hunk and of the ROM */
    pc?: number;
    /** Cycles spent out of an instruction: interrupt processing */
    irq: boolean;
    /** CPU cycles */
    cycles: number;
    /** Registers before the instruction: d0-d7, a0-a7, sr */
    registers: Uint32Array;
    sp: number;
    sr: number;
}

export interface CapturedFrame {
    chipsetFlags: number;
    customRegs: number[];
    agaColors: number[];
    dmaRecords: DmaRecord[];
    gfxResources: GfxResource[];
    idleCycles: number;
    samples: Sample[];
    screenshot?: string;
}

/** Does this DMA cycle read an instruction word for the CPU? */
export function isCodeFetch(record: DmaRecord | undefined): boolean {
    return record !== undefined && record.reg !== undefined && record.type === DMA_TYPE_CPU && record.extra === 0;
}

export class ProfileFile {
    /** Addresses of the hunks of the program */
    readonly sections: number[] = [];
    readonly systemStackLower: number;
    readonly systemStackUpper: number;
    readonly stackLower: number;
    readonly stackUpper: number;
    readonly kickRom: Buffer;
    readonly chipMem: Buffer;
    readonly slowMem: Buffer;
    readonly baseClock: number;
    readonly cpuCycleUnit: number;
    readonly frames: CapturedFrame[] = [];
    private offset = 0;

    constructor(private readonly buffer: Buffer) {
        const frameCount = this.u32();
        const sectionCount = this.u32();
        for (let i = 0; i < sectionCount; i++) {
            this.sections.push(this.u32());
        }
        this.systemStackLower = this.u32();
        this.systemStackUpper = this.u32();
        this.stackLower = this.u32();
        this.stackUpper = this.u32();
        this.kickRom = this.block();
        this.chipMem = this.block();
        this.slowMem = this.block();
        this.baseClock = this.u32();
        this.cpuCycleUnit = this.u32();
        for (let i = 0; i < frameCount; i++) {
            this.frames.push(this.readFrame());
        }
    }

    /**
     * Content of the memory at the beginning of the capture, or undefined if it is not in the file (fast memory)
     */
    readMemory(address: number, length: number): Buffer | undefined {
        const regions: [number, Buffer][] = [
            [0, this.chipMem],
            [SLOW_MEMORY_START, this.slowMem],
            [KICKSTART_END - this.kickRom.length, this.kickRom],
        ];
        for (const [start, content] of regions) {
            if (address >= start && address + length <= start + content.length) {
                return content.subarray(address - start, address - start + length);
            }
        }
        return undefined;
    }

    private u32(): number {
        const value = this.buffer.readUInt32LE(this.offset);
        this.offset += 4;
        return value;
    }

    private bytes(size: number): Buffer {
        if (this.offset + size > this.buffer.length) {
            throw new Error('The profile written by the emulator is truncated.');
        }
        const content = this.buffer.subarray(this.offset, this.offset + size);
        this.offset += size;
        return content;
    }

    /** A block preceded by its size */
    private block(): Buffer {
        return this.bytes(this.u32());
    }

    private readFrame(): CapturedFrame {
        const registers = this.block();
        if (registers.length !== CUSTOM_REGISTERS_SIZE) {
            throw new Error(`Unsupported profile format: ${registers.length} bytes of custom registers.`);
        }
        const customRegs: number[] = [];
        for (let i = 0; i < 256; i++) {
            customRegs.push(registers.readUInt16BE(4 + i * 2));
        }
        const colors = this.block();
        const agaColors: number[] = [];
        if (colors.length === AGA_COLORS_SIZE) {
            for (let i = 0; i < 256; i++) {
                agaColors.push(colors.readUInt32BE(i * 4));
            }
        }
        const dmaRecords = this.readDmaRecords();
        const gfxResources = this.readResources();
        this.u32(); // cycles of the frame
        const idleCycles = this.u32();
        const samples = this.readSamples();
        const screenshotSize = this.u32();
        const screenshotType = this.u32() === 0 ? 'jpg' : 'png';
        const screenshot = this.bytes(screenshotSize);
        return {
            chipsetFlags: registers.readUInt32BE(0),
            customRegs,
            agaColors,
            dmaRecords,
            gfxResources,
            idleCycles,
            samples,
            screenshot: screenshotSize
                ? `data:image/${screenshotType};base64,${screenshot.toString('base64')}`
                : undefined,
        };
    }

    /**
     * Place of a DMA record of FS-UAE in the frame: its position, or its place in the file if it has none (free cycle)
     */
    private gridIndex(hpos: number, vpos: number, i: number): number | undefined {
        if (hpos < 0) {
            const place = Math.floor(i / DMA_HPOS) * FS_UAE_ROW + (i % DMA_HPOS);
            hpos = place % FS_UAE_LINE;
            vpos = Math.floor(place / FS_UAE_LINE);
        }
        return hpos >= 0 && hpos < DMA_HPOS && vpos >= 0 && vpos < DMA_VPOS ? vpos * DMA_HPOS + hpos : undefined;
    }

    private readDmaRecords(): DmaRecord[] {
        const size = this.u32();
        const count = this.u32();
        const start = DMA_RECORD_OFFSETS[size];
        if (start === undefined || count !== DMA_HPOS * DMA_VPOS) {
            throw new Error(`Unsupported profile format: ${count} DMA records of ${size} bytes.`);
        }
        const content = this.bytes(size * count);
        const records = Array.from({ length: count }, (): DmaRecord => (start === 0 ? {} : { missing: true }));
        for (let i = 0; i < count; i++) {
            const o = i * size + start;
            const index = start === 0 ? i : this.gridIndex(content.readInt32LE(i * size), content.readInt32LE(i * size + 4), i);
            const reg = content.readUInt16LE(o);
            const evt = content.readUInt32LE(o + 16);
            if (index === undefined) {
                continue;
            }
            if (reg !== NO_REGISTER) {
                records[index] = {
                    reg,
                    dat: content.readUInt32LE(o + 2),
                    datHi: content.readUInt32LE(o + 6),
                    size: content.readUInt16LE(o + 10),
                    addr: content.readUInt32LE(o + 12),
                    evt,
                    type: content.readInt16LE(o + 29),
                    extra: content.readUInt16LE(o + 31),
                    intlev: content.readInt8(o + 33),
                };
            } else {
                records[index] = evt ? { evt } : {};
            }
        }
        return records;
    }

    private readResources(): GfxResource[] {
        const size = this.u32();
        const count = this.u32();
        if (count > 0 && size !== RESOURCE_SIZE) {
            throw new Error(`Unsupported profile format: resources of ${size} bytes.`);
        }
        const content = this.bytes(size * count);
        const resources: GfxResource[] = [];
        for (let o = 0; o < content.length; o += size) {
            const resource: GfxResource = {
                address: content.readUInt32LE(o),
                size: content.readUInt32LE(o + 4),
                name: content.toString('latin1', o + 8, o + 40).replace(/\0.*$/s, ''),
                type: content.readUInt16LE(o + 40),
                flags: content.readUInt16LE(o + 42),
            };
            if (resource.type === 0) {
                resource.bitmap = {
                    width: content.readUInt16LE(o + 44),
                    height: content.readUInt16LE(o + 46),
                    numPlanes: content.readUInt16LE(o + 48),
                };
            } else if (resource.type === 1) {
                resource.palette = { numEntries: content.readUInt16LE(o + 44) };
            }
            resources.push(resource);
        }
        return resources;
    }

    /** The samples are a list of: [pc] ~cycles registers */
    private readSamples(): Sample[] {
        const count = this.u32();
        const words = new Uint32Array(count);
        for (let i = 0; i < count; i++) {
            words[i] = this.u32();
        }
        const samples: Sample[] = [];
        let pc: number | undefined;
        for (let i = 0; i < count; i++) {
            const word = words[i];
            if (word < CYCLES_LIMIT) {
                pc ??= word; // the first one is the PC, the others are its callers
                continue;
            }
            const registers = words.subarray(i + 1, i + 1 + REGISTER_COUNT);
            const irq = pc === IRQ_MARKER;
            samples.push({
                pc: irq || pc === undefined ? undefined : this.absoluteAddress(pc),
                irq,
                cycles: 0xffffffff - word,
                registers,
                sp: registers[A7],
                sr: registers[SR],
            });
            i += REGISTER_COUNT;
            pc = undefined;
        }
        return samples;
    }

    /** The PCs of the program are relative to its first hunk, those of the ROM are absolute */
    private absoluteAddress(pc: number): number {
        return pc >= KICKSTART_START ? pc : pc + (this.sections[0] ?? 0);
    }
}
