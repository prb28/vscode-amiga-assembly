import { DmaRecord } from '../../backend/profile_types';
import { BLTCON1Flags } from '../custom';
import { Blit, DmaTypes, GetCustomRegsAfterDma, GetMemoryAfterDma, Memory } from '../dma';
import { IProfileModel } from '../model';
import { blitEnd } from './activity';
import { Bitplanes } from './bitplanes';
import { canvasColor } from './memoryPicture';

/** The words that a blit reads and writes, from the bus, at their place in the block of memory */

const A = 0, C = 2;
export const D = 3;
/** Words not recorded by FS-UAE, that can be skipped to find the next one */
const MAX_SKIPPED = 4096;

interface Use { time: number; dat: number }

export interface Cell {
	addr: number;
	before: number; // in the memory, when the blit starts
	uses: Use[]; // reads, or writes. Several writes for a line. Empty: not recorded
	mask: number; // bits that are used
}

export interface BlitPicture {
	channel: number; // 0 to 3: A to D
	columns: number; // words
	rows: number;
	cells: Cell[];
	depth: number; // rows for a line of the picture: the bitplanes, when they are interleaved
}

type TimedRecord = { time: number; record: DmaRecord };

export const isLine = (blit: Blit): boolean => (blit.BLTCON1 & BLTCON1Flags.LINE) !== 0;
export const isUsed = (blit: Blit, channel: number): boolean => (blit.BLTCON0 & (0x800 >> channel)) !== 0;
const isDescending = (blit: Blit): boolean => (blit.BLTCON1 & BLTCON1Flags.DESC) !== 0;

/** Rows of a blit that make a line of the picture: the number of bitplanes when they are interleaved, 1 if not */
export function blitDepth(blit: Blit, bitplanes: Bitplanes | undefined): number {
	if(!bitplanes?.interleaved || isLine(blit))
		return 1;
	const depth = bitplanes.words.length;
	const lineBytes = bitplanes.width * 2;
	if(blit.BLTSIZH * 2 + blit.BLTxMOD[D] !== lineBytes || blit.BLTSIZV % depth !== 0)
		return 1;
	// it must start with the first bitplane. Not checked out of the displayed picture, for a double buffer
	const offset = blit.BLTxPT[D] - bitplanes.words[0][bitplanes.first]?.[0]?.addr;
	const isShown = offset >= 0 && offset < lineBytes * depth * (bitplanes.last - bitplanes.first + 1);
	return isShown && !isDescending(blit) && offset % (lineBytes * depth) >= lineBytes ? 1 : depth;
}

function getBlock(records: TimedRecord[], blit: Blit, channel: number, memory: Memory, depth: number): BlitPicture {
	const { BLTSIZH: columns, BLTSIZV: rows } = blit;
	const count = columns * rows;
	const ordered: Cell[] = []; // as the blitter does: from the end when it is descending
	for(let i = 0; i < count; i++) {
		const column = i % columns;
		const offset = i * 2 + Math.floor(i / columns) * blit.BLTxMOD[channel];
		const addr = (blit.BLTxPT[channel] + (isDescending(blit) ? -offset : offset)) & 0x1ffffe;
		let mask = 0xffff;
		if(channel === A)
			mask = (column === 0 ? blit.BLTAFWM : 0xffff) & (column === columns - 1 ? blit.BLTALWM : 0xffff);
		ordered.push({ addr, before: memory.readWord(addr), uses: [], mask });
	}
	let next = 0;
	for(const { time, record } of records) {
		const limit = Math.min(count, next + MAX_SKIPPED);
		let i = next;
		while(i < limit && ordered[i].addr !== (record.addr & 0x1ffffe))
			i++;
		if(i < limit) {
			ordered[i].uses.push({ time, dat: record.dat & 0xffff });
			next = i + 1;
		}
	}
	return { channel, columns, rows, cells: isDescending(blit) ? ordered.reverse() : ordered, depth };
}

/** In line mode, the blitter writes a word for each pixel: this is the part of the bitplane around the line */
function getLine(records: TimedRecord[], blit: Blit, memory: Memory): BlitPicture | undefined {
	const stride = blit.BLTxMOD[C]; // bytes of a line of the bitplane
	if(stride <= 0 || !records.length)
		return undefined;
	const first = records[0].record.addr;
	let x = 0, y = 0, last = first;
	const points = records.map(({ time, record }) => {
		// the next pixel is in the same word, or beside
		const lines = Math.round((record.addr - last) / stride);
		x += (record.addr - last - lines * stride) / 2;
		y += lines;
		last = record.addr;
		return { x, y, time, dat: record.dat & 0xffff };
	});
	const left = Math.min(...points.map((p) => p.x)), top = Math.min(...points.map((p) => p.y));
	const columns = Math.max(...points.map((p) => p.x)) - left + 1;
	const rows = Math.max(...points.map((p) => p.y)) - top + 1;
	const cells: Cell[] = [];
	for(let i = 0; i < columns * rows; i++) {
		const addr = first + (top + Math.floor(i / columns)) * stride + (left + i % columns) * 2;
		cells.push({ addr, before: memory.readWord(addr), uses: [], mask: 0xffff });
	}
	for(const point of points)
		cells[(point.y - top) * columns + point.x - left].uses.push({ time: point.time, dat: point.dat });
	return { channel: D, columns, rows, cells, depth: 1 };
}

/** The blocks of memory of a blit. memory: when it starts */
function getBlitPictures(dmaRecords: DmaRecord[], blit: Blit, end: number, memory: Memory, depth: number): BlitPicture[] {
	const records: TimedRecord[][] = [[], [], [], []];
	for(let time = blit.cycleStart; time < end; time++) {
		const record = dmaRecords[time];
		if(record.type === DmaTypes.BLITTER && record.addr !== undefined)
			records[record.reg === 0 ? D : record.extra & 3].push({ time, record });
	}
	if(isLine(blit)) {
		const line = getLine(records[D], blit, memory);
		return line ? [line] : [];
	}
	return [0, 1, 2, 3].filter((channel) => isUsed(blit, channel)).map((channel) => getBlock(records[channel], blit, channel, memory, depth));
}

/** The blocks of memory of a blit, and the colors to show them */
export function getBlitBlocks(model: IProfileModel, index: number, bitplanes: Bitplanes | undefined): { pictures: BlitPicture[]; palette: number[] } {
	const { dmaRecords, customRegs } = model.amiga;
	const blit = model.blits[index];
	const memory = GetMemoryAfterDma(model.memory, dmaRecords, blit.cycleStart);
	const regs = GetCustomRegsAfterDma(customRegs, dmaRecords, blit.cycleStart);
	const depth = blitDepth(blit, bitplanes);
	return {
		pictures: getBlitPictures(dmaRecords, blit, blitEnd(model.blits, index), memory, depth),
		palette: Array.from({ length: 1 << depth }, (_, i) => canvasColor(regs, i & 31)),
	};
}

/** Half-way to gray: what the blitter has not read or written yet */
const pale = (color: number) => (((color >>> 1) & 0x7f7f7f) + 0x404040 | 0xff000000) >>> 0;

/** Pixels of a block of memory at a time: 0xAABBGGRR, 0 for those that are not used. palette: from getBlitBlocks */
export function getBlitPixels({ channel, columns, rows, cells, depth }: BlitPicture, blit: Blit, palette: number[], time: number): Uint32Array {
	const finished = time >= (blit.cycleEnd ?? Infinity);
	const height = rows / depth, width = columns * 16;
	const result = new Uint32Array(width * height);
	for(let y = 0; y < height; y++) {
		for(let column = 0; column < columns; column++) {
			let used = true, known = true, mask = 0xffff;
			const planes: number[] = [];
			for(let plane = 0; plane < depth; plane++) {
				const cell = cells[(y * depth + plane) * columns + column];
				const done = cell.uses.filter(({ time: use }) => use <= time).pop();
				used = used && (done !== undefined || finished);
				// a result that is not recorded is not known. But a line only writes some of the words
				known = known && (done !== undefined || !finished || channel !== D || isLine(blit));
				planes.push(done?.dat ?? (channel === D ? cell.before : cell.uses[0]?.dat ?? cell.before));
				mask &= cell.mask;
			}
			for(let i = 0; i < 16 && known; i++) {
				if(!(mask & (0x8000 >> i)))
					continue;
				const number = planes.reduce((sum, word, plane) => sum | ((word >> (15 - i)) & 1) << plane, 0);
				const color = depth > 1 ? palette[number] : number ? 0xffffffff : 0xff000000;
				result[y * width + column * 16 + i] = used ? color : pale(color);
			}
		}
	}
	return result;
}

/** Operations that programs use, with the bit of D for each value of the bits of A, B and C */
const OPERATIONS: [string, (a: boolean, b: boolean, c: boolean) => boolean][] = [
	['0', () => false], ['1', () => true],
	['A', (a) => a], ['B', (_a, b) => b], ['C', (_a, _b, c) => c],
	['not A', (a) => !a], ['not B', (_a, b) => !b], ['not C', (_a, _b, c) => !c],
	['A or B', (a, b) => a || b], ['A or C', (a, _b, c) => a || c], ['B or C', (_a, b, c) => b || c], ['A or B or C', (a, b, c) => a || b || c],
	['A and B', (a, b) => a && b], ['A and C', (a, _b, c) => a && c], ['B and C', (_a, b, c) => b && c], ['A and B and C', (a, b, c) => a && b && c],
	['A xor B', (a, b) => a !== b], ['A xor C', (a, _b, c) => a !== c], ['B xor C', (_a, b, c) => b !== c],
	['C, erased where A is 1', (a, _b, c) => !a && c], ['B, erased where A is 1', (a, b) => !a && b],
	['B where A is 1, C elsewhere', (a, b, c) => a ? b : c], ['C where A is 1, B elsewhere', (a, b, c) => a ? c : b],
	['A where B is 1, C elsewhere', (a, b, c) => b ? a : c],
	['(A and B) or C', (a, b, c) => a && b || c], ['(A and B) xor C', (a, b, c) => (a && b) !== c],
];

/** How the bits of D are computed, and the sources that count */
export function describeOperation(minterms: number): { text: string; depends: number[] } {
	const value = (i: number) => ((minterms >> i) & 1) !== 0;
	const all = [0, 1, 2, 3, 4, 5, 6, 7];
	const depends = [0, 1, 2].filter((channel) => all.some((i) => value(i) !== value(i ^ (4 >> channel))));
	const found = OPERATIONS.find(([, f]) => all.every((i) => f((i & 4) !== 0, (i & 2) !== 0, (i & 1) !== 0) === value(i)));
	return { text: found?.[0] ?? `the combination $${minterms.toString(16).padStart(2, '0')} of ${depends.map((i) => 'ABC'[i]).join(', ')}`, depends };
}
