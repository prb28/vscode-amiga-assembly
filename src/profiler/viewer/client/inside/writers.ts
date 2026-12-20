import { DmaRecord } from '../../backend/profile_types';
import { SymbolInformation } from '../../symbols';
import { DmaTypes } from '../dma';
import { IProfileModel } from '../model';
import { activityAt, describeBlit, getActivities, placeOf } from './activity';
import { isLine, isUsed } from './blitWords';

/** Who wrote a word of the memory: in this frame, or in the frames captured before it */

/** For each frame, the times when each word of the memory is written, in order */
const writes = new WeakMap<DmaRecord[], Map<number, number[]>>();

function getWrites(dmaRecords: DmaRecord[]): Map<number, number[]> {
	let index = writes.get(dmaRecords);
	if(!index) {
		index = new Map();
		const add = (addr: number, time: number) => {
			const times = index.get(addr);
			if(times)
				times.push(time);
			else
				index.set(addr, [time]);
		};
		dmaRecords.forEach(({ reg, addr, type }, time) => {
			if(addr === undefined)
				return;
			if(reg === 0) {
				if(type === DmaTypes.BLITTER)
					add(addr & ~1, time);
			} else if((reg & 0x1100) === 0x1100) { // CPU: 1, 2 or 4 bytes
				add(addr & ~1, time);
				if((reg & 0xff) === 4)
					add((addr & ~1) + 2, time);
			}
		});
		writes.set(dmaRecords, index);
	}
	return index;
}

/** The value read later is the one of this write. If not, the last write is not recorded (FS-UAE) */
function isSame({ reg, addr, dat }: DmaRecord, word: number, value: number): boolean {
	if(reg !== 0 && (reg & 0xff) === 1)
		return (dat & 0xff) === (addr & 1 ? value & 0xff : value >> 8);
	const isHigh = reg !== 0 && (reg & 0xff) === 4 && addr === word;
	return ((isHigh ? dat >>> 16 : dat) & 0xffff) === value;
}

export interface Write { frame: number; time: number; known: boolean }

/** Last write of a word before a time of a frame. undefined: before the first frame of the capture */
export function findWriter(models: IProfileModel[], frame: number, word: { addr: number; time: number; dat: number }): Write | undefined {
	for(let i = frame; i >= 0; i--) {
		const { dmaRecords } = models[i].amiga;
		const times = getWrites(dmaRecords).get(word.addr) ?? [];
		for(let j = times.length - 1; j >= 0; j--) {
			if(i < frame || times[j] < word.time)
				return { frame: i, time: times[j], known: isSame(dmaRecords[times[j]], word.addr, word.dat) };
		}
	}
	return undefined;
}

const activities = new WeakMap<IProfileModel, ReturnType<typeof getActivities>>();

/** The blit or the routine that did a write */
export function describeWriter(model: IProfileModel, time: number, symbols: SymbolInformation[]): string {
	if(model.amiga.dmaRecords[time].type === DmaTypes.BLITTER) {
		const index = model.blits.reduce((found, { cycleStart }, i) => cycleStart < time ? i : found, -1);
		const blit = model.blits[index];
		if(!blit)
			return 'written by the blitter';
		const sources = isLine(blit) ? [] : [0, 1, 2].filter((channel) => isUsed(blit, channel)).map((channel) => placeOf(blit.BLTxPT[channel], symbols));
		return `written by the blitter, that ${describeBlit(blit).text}${sources.length ? ` from ${sources.join(' and ')}` : ''} (blit ${index + 1})`;
	}
	if(!activities.has(model))
		activities.set(model, getActivities(model));
	const routine = activityAt(activities.get(model).cpu, time)?.text;
	return `written by the CPU${routine?.startsWith('runs ') ? `, that ${routine}` : ''}`;
}
