import * as fs from 'fs';
import * as path from 'path';
import { Hunk } from 'uae-dap/out/src/amigaHunkParser';

export interface Segment {
    name: string;
    address: number;
    size: number;
    code: boolean;
}

export interface ProgramSymbol {
    name: string;
    address: number;
    size: number;
    segment: Segment;
}

export interface SourceLocation {
    address: number;
    file: string;
    /** 1-based */
    line: number;
}

/** Index of the last element at or before an address, -1 if there is none */
function floorIndex(elements: readonly { address: number }[], address: number): number {
    let low = 0;
    let high = elements.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (elements[middle].address <= address) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    return low - 1;
}

/**
 * Symbols and source lines of a program loaded in memory
 */
export class ProgramSymbols {
    readonly segments: Segment[] = [];
    readonly symbols: ProgramSymbol[] = [];
    readonly lines: SourceLocation[] = [];

    /**
     * @param hunks Hunks of the program
     * @param addresses Address of each hunk
     * @param baseDir Directory of the source files with a relative path
     */
    constructor(hunks: Hunk[], addresses: number[], baseDir?: string) {
        const files = new Map<string, string>();
        const resolveFile = (name: string) => {
            let file = files.get(name);
            if (file === undefined) {
                file = path.normalize(name);
                if (baseDir && !path.isAbsolute(file) && fs.existsSync(path.join(baseDir, file))) {
                    file = path.join(baseDir, file);
                }
                files.set(name, file);
            }
            return file;
        };
        hunks.slice(0, addresses.length).forEach((hunk, i) => {
            const segment: Segment = {
                name: `${hunk.hunkType}_${i}`,
                address: addresses[i],
                size: Math.max(hunk.allocSize, hunk.dataSize ?? 0),
                code: hunk.hunkType === 'CODE',
            };
            this.segments.push(segment);
            for (const { name, offset } of hunk.symbols) {
                this.symbols.push({ name, address: segment.address + offset, size: 0, segment });
            }
            for (const info of hunk.lineDebugInfo) {
                const file = resolveFile(info.sourceFilename);
                for (const { line, offset } of info.lines) {
                    this.lines.push({ address: segment.address + offset, file, line });
                }
            }
        });
        this.segments.sort((a, b) => a.address - b.address);
        this.symbols.sort((a, b) => a.address - b.address);
        this.lines.sort((a, b) => a.address - b.address);
        this.symbols.forEach((symbol, i) => {
            const segmentEnd = symbol.segment.address + symbol.segment.size;
            symbol.size = Math.min(this.symbols[i + 1]?.address ?? segmentEnd, segmentEnd) - symbol.address;
        });
    }

    segmentAt(address: number): Segment | undefined {
        const segment = this.segments[floorIndex(this.segments, address)];
        return segment && address < segment.address + segment.size ? segment : undefined;
    }

    /** Symbol at an address, or the last one before it in the same segment */
    symbolAt(address: number): ProgramSymbol | undefined {
        const symbol = this.symbols[floorIndex(this.symbols, address)];
        return symbol && symbol.segment === this.segmentAt(address) ? symbol : undefined;
    }

    /** Source line that generated the code at an address */
    lineAt(address: number): SourceLocation | undefined {
        const segment = this.segmentAt(address);
        const line = this.lines[floorIndex(this.lines, address)];
        return segment && line && line.address >= segment.address ? line : undefined;
    }
}
