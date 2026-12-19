import { DmaRecord } from '../backend/profile_types';
import { Blit, IScreen } from './dma';

/** Rectangle of a blit, in pixels of the bitmap */
export interface BlitRect {
	left: number;
	top: number;
	width: number;
	height: number;
	active: boolean;
}

/** Number of bytes written to the memory by an access, 0 for a read */
function writtenBytes(reg: number): number {
	if(reg === 0) // blitter
		return 2;
	if((reg & 0x1100) === 0x1100) // CPU
		return reg & 0xff;
	return 0;
}

/** Calls `visit` for each access writing to the bitmap, with the position of its first byte (x in bytes) */
function forEachWrite(screen: IScreen, dmaRecords: DmaRecord[], start: number, end: number, visit: (x: number, y: number, bytes: number) => void) {
	const lineBytes = screen.width / 8;
	for(let i = start; i < end && i < dmaRecords.length; i++) {
		const { addr, reg } = dmaRecords[i];
		if(addr === undefined || addr === 0xffffffff)
			continue;
		const bytes = writtenBytes(reg);
		if(!bytes)
			continue;
		for(let p = 0; p < screen.planes.length; p++) {
			const offset = addr - screen.planes[p];
			const lineSize = lineBytes + screen.modulos[p & 1];
			if(offset < 0 || lineSize <= 0)
				continue;
			const y = Math.floor(offset / lineSize);
			const x = offset % lineSize;
			if(y < screen.height && x < lineBytes) {
				visit(x, y, Math.min(bytes, lineBytes - x));
				break;
			}
		}
	}
}

/**
 * Number of writes to each byte of the bitmap, all the bitplanes together
 * @param end DMA cycle
 */
export function getOverdraw(screen: IScreen, dmaRecords: DmaRecord[], end: number): Uint16Array {
	const lineBytes = screen.width / 8;
	const overdraw = new Uint16Array(lineBytes * screen.height);
	forEachWrite(screen, dmaRecords, 0, end, (x, y, bytes) => {
		for(let i = 0; i < bytes; i++)
			overdraw[y * lineBytes + x + i]++;
	});
	return overdraw;
}

/**
 * Rectangles of what the blits really wrote to the bitmap: right for the lines, the descending blits and those partly outside
 * @param end DMA cycle
 */
export function getBlitRects(screen: IScreen, blits: Blit[], dmaRecords: DmaRecord[], end: number): BlitRect[] {
	const rects: BlitRect[] = [];
	blits.forEach((blit, index) => {
		if(blit.cycleStart >= end)
			return;
		let [left, top, right, bottom] = [Infinity, Infinity, -1, -1];
		const blitEnd = Math.min(end, blits[index + 1]?.cycleStart ?? dmaRecords.length);
		const blitterOnly = dmaRecords.slice(blit.cycleStart, blitEnd).filter(({ reg }) => reg === 0);
		forEachWrite(screen, blitterOnly, 0, blitterOnly.length, (x, y, bytes) => {
			left = Math.min(left, x);
			right = Math.max(right, x + bytes);
			top = Math.min(top, y);
			bottom = Math.max(bottom, y + 1);
		});
		if(right > 0)
			rects.push({ left: left * 8, top, width: (right - left) * 8, height: bottom - top, active: blit.cycleEnd > end });
	});
	return rects;
}

/** Number of accesses writing to the bitmap */
export function countWrites(screen: IScreen, dmaRecords: DmaRecord[], end: number): number {
	let count = 0;
	forEachWrite(screen, dmaRecords, 0, end, () => count++);
	return count;
}
