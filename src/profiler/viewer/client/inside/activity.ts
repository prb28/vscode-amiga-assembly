import { WAIT_NAMES } from '../../../profileSummary';
import { DmaRecord } from '../../backend/profile_types';
import { CopperInstructionType, CopperMove, CopperWait } from '../copperDisassembler';
import { BLTCON0Flags, BLTCON1Flags, Custom, DMACONFlags } from '../custom';
import { BEAM_OFFSET, Blit, CpuCyclesToDmaCycles, displayLeft, displayTop, DmaEvents, DmaTypes, GetCustomRegsAfterDma, lineOf, NR_DMA_REC_HPOS, NR_DMA_REC_VPOS, pixelIndex, slotOf, timeOf } from '../dma';
import { IProfileModel } from '../model';
import { PixelSource } from '../screen';
import { SymbolInformation } from '../../symbols';

/**
 * What each part of the Amiga does during a frame, found in the records of the chip bus.
 * All the times are indexes in the records (DMA cycles). They are not line * 227 + slot: see BEAM_OFFSET in dma.ts.
 * The facts about the bus are from the Amiga Hardware Reference Manual, chapters 2, 6 and 7.
 */

export const LINE = NR_DMA_REC_HPOS;
export const FRAME = NR_DMA_REC_HPOS * NR_DMA_REC_VPOS;

export { lineOf, pixelIndex, slotOf, timeOf };
export const FIRST = BEAM_OFFSET;

/** Rows of the drawing of a line */
export const enum Lane { beam, bitplanes, sprites, audio, refresh, copper, blitter, cpu, bus }

/** Row of the device that uses a slot */
const LANES = new Map<number, Lane>([
	[DmaTypes.BITPLANE, Lane.bitplanes], [DmaTypes.SPRITE, Lane.sprites], [DmaTypes.AUDIO, Lane.audio],
	[DmaTypes.REFRESH, Lane.refresh], [DmaTypes.DISK, Lane.refresh], [DmaTypes.COPPER, Lane.copper],
	[DmaTypes.BLITTER, Lane.blitter], [DmaTypes.CPU, Lane.cpu],
]);
export const laneOf = (record: DmaRecord): Lane | undefined => LANES.get(record.type);

/** Something that lasts: the device works without the bus all the time, or it waits */
export interface Activity {
	start: number;
	end: number; // exclusive
	wait: boolean;
	label: string; // on the drawing
	text: string; // after the name of the device
}

/** Moment when a device acts on another one */
export interface Meeting {
	time: number;
	from: Lane;
	to: Lane;
	kind: 'copper' | 'blitStart' | 'blitEnd' | 'interrupt' | 'color';
	text: string;
}

export interface Activities {
	cpu: Activity[];
	copper: Activity[];
	blitter: Activity[];
	meetings: Meeting[];
	refused: Set<number>; // slots the CPU wanted, and that the blitter kept
	copperAt: Map<number, string>; // instruction read at a time
	used: Set<Lane>; // devices that use the bus in this frame
}

const COLORS = 0xdff180;
const NO_OP = 0x1fe;
/** Start of the horizontal blanking, in the manual: before, the beam still draws the right border */
const BLANKING = 0x0f;
const customOffset = (name: string) => Custom.ByName(name).adr - 0xdff000;
const hex = (value: number, digits = 0) => '$' + (value >>> 0).toString(16).padStart(digits, '0');

/** Line of the WAIT of the copper: it only compares 8 bits, so the lines from 256 restart at 0 */
function waitLine(insn: CopperWait, time: number): number {
	return insn.vertical + (lineOf(time) >= 256 ? 256 : 0);
}

function getCopper(model: IProfileModel, meetings: Meeting[], copperAt: Map<number, string>): Activity[] {
	const activities: Activity[] = [];
	const instructions = model.copper;
	for(let i = 0; i < instructions.length; i++) {
		const { insn, cycle } = instructions[i];
		if(insn instanceof CopperMove)
			copperAt.set(cycle, `write ${hex(insn.RD, 4)} to ${insn.label ?? hex(insn.DA)}`);
		if(!(insn instanceof CopperWait)) {
			if(insn.instructionType === CopperInstructionType.SKIP)
				copperAt.set(cycle, 'skip the next instruction if the beam is far enough');
			continue;
		}
		const next = instructions[i + 1];
		const start = cycle + 3; // after its second word
		const end = next?.cycle ?? FRAME;
		if(insn.isEnd() || !next) {
			copperAt.set(cycle, 'wait for a position that never comes: the end of the list');
			activities.push({ start, end, wait: true, label: 'end of its list', text: 'has finished its list: it sleeps until the next picture' });
			continue;
		}
		const line = waitLine(insn, next.cycle);
		const place = insn.horizontal ? `line ${line}, position ${insn.horizontal}` : `line ${line}`;
		const blitter = insn.BFD === 0 ? ' and the end of the blit' : '';
		copperAt.set(cycle, `wait for ${place}${blitter}`);
		if(end - start < 4)
			continue; // already there
		activities.push({
			start, end, wait: true, label: `waits for ${place}`,
			text: `waits for the beam to reach ${place}${blitter}, without using the bus`
		});
		meetings.push({
			time: end, from: Lane.beam, to: Lane.copper, kind: 'copper',
			text: next.insn instanceof CopperMove
				? `The beam reaches ${place}: the Copper wakes up, and writes ${hex(next.insn.RD, 4)} to ${next.insn.label ?? hex(next.insn.DA)}.`
				: `The beam reaches ${place}: the Copper wakes up and goes on with its list.`
		});
	}
	return activities;
}

/** After the last word that a blit uses */
export const blitEnd = (blits: Blit[], index: number): number => blits[index].cycleEnd ?? blits[index + 1]?.cycleStart ?? FRAME;

/** What a blit does, from its control registers */
export function describeBlit(blit: Blit): { label: string; text: string } {
	const size = `${blit.BLTSIZH * 16}×${blit.BLTSIZV}`;
	const block = `${blit.BLTSIZV} rows of ${blit.BLTSIZH * 16} pixels`; // the rows of all the bitplanes, if they are interleaved
	const sources = [BLTCON0Flags.USEA, BLTCON0Flags.USEB, BLTCON0Flags.USEC].filter((flag) => blit.BLTCON0 & flag).length;
	if(blit.BLTCON1 & BLTCON1Flags.LINE)
		return { label: `line, ${blit.BLTSIZV} pixels`, text: `draws a line of ${blit.BLTSIZV} pixels` };
	if(sources === 0) {
		const action = (blit.BLTCON0 & 0xff) === 0 ? 'clears' : 'fills';
		return { label: `${action} ${size}`, text: `${action} ${block}` };
	}
	if(blit.BLTCON1 & (BLTCON1Flags.EFE | BLTCON1Flags.IFE))
		return { label: `area fill ${size}`, text: `fills the areas of ${block}` };
	return sources === 1
		? { label: `copies ${size}`, text: `copies ${block}` }
		: { label: `combines ${size}`, text: `combines ${sources} sources in ${block}` };
}

/** Longest time that the 68000 works without the bus, in slots: a division, 158 clocks */
const LONGEST_INSTRUCTION = 79;
const DMACON = customOffset('DMACON') >> 1;

/** With BLTPRI, the blitter never leaves the bus: the CPU is stopped at its next access, until the end of the blit */
function getStops(model: IProfileModel): { start: number; end: number }[] {
	const { dmaRecords, customRegs } = model.amiga;
	const stops: { start: number; end: number }[] = [];
	model.blits.forEach(({ cycleStart }, i) => {
		if(!(GetCustomRegsAfterDma(customRegs, dmaRecords, cycleStart)[DMACON] & DMACONFlags.BLTPRI))
			return;
		const blitStop = blitEnd(model.blits, i);
		let last = cycleStart;
		for(let time = cycleStart + 1; time <= blitStop; time++) {
			if(time < blitStop && dmaRecords[time].type !== DmaTypes.CPU)
				continue;
			if(time - last > LONGEST_INSTRUCTION)
				stops.push({ start: last + 1, end: time });
			last = time;
		}
	});
	return stops;
}

/** Time of the routines when the CPU is stopped by a blit with BLTPRI, in DMA cycles. The loops that wait are not counted */
export function getStoppedWork(model: IProfileModel): number {
	const stops = getStops(model);
	if(!stops.length)
		return 0;
	const work = getCpu(model).filter(({ wait }) => !wait);
	return stops.reduce((sum, { start, end }) =>
		work.reduce((total, a) => total + Math.max(0, Math.min(a.end, end) - Math.max(a.start, start)), sum), 0);
}

function addStops(model: IProfileModel, cpu: Activity[], refused: Set<number>): Activity[] {
	const { dmaRecords } = model.amiga;
	let activities = cpu;
	for(const { start, end } of getStops(model)) {
		for(let slot = start; slot < end; slot++) {
			if(dmaRecords[slot].type === DmaTypes.BLITTER)
				refused.add(slot);
		}
		activities = activities.flatMap((a) => a.start >= end || a.end <= start ? [a]
			: [{ ...a, end: start }, { ...a, start: end }].filter((part) => part.end > part.start));
		activities.push({ start, end, wait: true, label: STOPPED, text: 'is stopped: it asks for the bus, but the blitter keeps it until the end of the blit (BLTPRI is set)' });
	}
	return activities.sort((a, b) => a.start - b.start);
}

function getBlitter(model: IProfileModel, meetings: Meeting[], cpu: Activity[]): Activity[] {
	const { dmaRecords } = model.amiga;
	return model.blits.map((blit, i) => {
		const start = blit.cycleStart;
		const end = blitEnd(model.blits, i);
		const { label, text } = describeBlit(blit);
		const byCopper = dmaRecords[start].type === DmaTypes.COPPER;
		meetings.push({
			time: start, from: byCopper ? Lane.copper : Lane.cpu, to: Lane.blitter, kind: 'blitStart',
			text: `The ${byCopper ? 'Copper' : 'CPU'} writes BLTSIZE: the blitter starts, and ${text} on its own.`
		});
		if(blit.cycleEnd !== undefined) {
			const atEnd = cpu.find((a) => a.start < end && a.end >= end)?.label;
			// it can have the bus again just before the last write
			const stopped = cpu.some((a) => a.label === STOPPED && a.start < end && a.end >= end - REFUSALS);
			const waiting = atEnd === WAIT_BLITTER || stopped;
			meetings.push({
				time: end, from: Lane.blitter, to: waiting ? Lane.cpu : Lane.bus, kind: 'blitEnd',
				text: stopped ? 'The blit is finished: the bus is free again for the CPU, that was stopped.'
					: waiting ? 'The blit is finished: the CPU, which was waiting for it, can go on.'
						: 'The blit is finished. The CPU did not wait for it: both worked at the same time.'
			});
		}
		return { start, end, wait: false, label, text };
	});
}

const WAIT_BLITTER = 'waits for the blitter';
const STOPPED = 'stopped by the blitter';

/** Routines run by the CPU */
function getCpu(model: IProfileModel): Activity[] {
	const activities: Activity[] = [];
	const nameOf = (node: number) => model.locations[model.nodes[node].locationId].callFrame.functionName;
	const hasInterrupt = model.amiga.dmaRecords.some(({ evt }) => evt & DmaEvents.CPUIRQ);
	let cycles = 0;
	let skipped: number | undefined;
	for(let i = 1; i < model.samples.length; i++) {
		const start = skipped ?? CpuCyclesToDmaCycles(cycles);
		skipped = undefined;
		cycles += model.timeDeltas[i - 1];
		const end = Math.min(CpuCyclesToDmaCycles(cycles), FRAME);
		const name = nameOf(model.samples[i]);
		// the emulator can mark the start of the frame as an interrupt: it belongs to the next instruction
		if(name === '[IRQ]' && !hasInterrupt) {
			skipped = start;
			continue;
		}
		const parent = model.nodes[model.samples[i]].parent;
		const inRoutine = parent ? ` (in ${nameOf(parent)})` : '';
		const activity = name === WAIT_NAMES.blitter
			? { wait: true, label: WAIT_BLITTER, text: `waits for the end of the blit${inRoutine}: it reads DMACONR again and again` }
			: name === WAIT_NAMES.idle
				? { wait: true, label: 'nothing to do', text: `has nothing to do${inRoutine}: it waits in a loop` }
				: { wait: false, label: name, text: name === '[IRQ]' ? 'runs the interrupt handler' : `runs ${name}` };
		const last = activities[activities.length - 1];
		if(last && last.text === activity.text)
			last.end = end;
		else if(end > start)
			activities.push({ start, end, ...activity });
	}
	return activities;
}

/** Sources of the interrupts of each level */
const INTERRUPTS = ['', 'serial port, disk or software', 'CIA-A: keyboard, timers, parallel port', 'vertical blank, Copper or blitter',
	'audio', 'serial port or disk', 'CIA-B: timers, disk index', 'external'];

/** Refusals before the blitter must leave a slot to the CPU */
export const REFUSALS = 3;

export function getActivities(model: IProfileModel): Activities {
	const meetings: Meeting[] = [];
	const copperAt = new Map<number, string>();
	const refused = new Set<number>();
	const { dmaRecords } = model.amiga;

	const cpu = addStops(model, getCpu(model), refused);
	const copper = getCopper(model, meetings, copperAt);
	const blitter = getBlitter(model, meetings, cpu);

	for(let time = 0; time < dmaRecords.length; time++) {
		const { evt, type, reg, addr, dat } = dmaRecords[time];
		// the CPU can change a color during the picture, as the Copper
		if(type === DmaTypes.CPU && (reg & 0x1100) === 0x1100 && addr >= COLORS && addr < COLORS + 64) {
			const line = lineOf(time);
			if(line >= displayTop) {
				meetings.push({
					time, from: Lane.cpu, to: Lane.beam, kind: 'color',
					text: `The CPU writes ${hex(dat & 0xffff, 4)} to ${Custom.ByAddr(addr & ~1)?.name}: the beam goes on with the new color.`
				});
			}
		}
		// set by the emulator when the CPU takes a slot of the blitter, after the refusals
		if(evt & DmaEvents.CPUBLITTERSTOLEN) {
			for(let i = 1; i <= REFUSALS && time >= i; i++)
				refused.add(time - i);
		}
		if(evt & DmaEvents.CPUIRQ) {
			// the level is in the next records
			const level = dmaRecords.slice(time, time + 2 * LINE).find(({ intlev }) => intlev > 0)?.intlev;
			const isFrame = time < LINE && level === 3;
			meetings.push({
				time, from: isFrame ? Lane.beam : Lane.bus, to: Lane.cpu, kind: 'interrupt',
				text: (isFrame ? 'The beam starts a new picture' : `Interrupt${level ? ` of level ${level} (${INTERRUPTS[level]})` : ''}`)
					+ ': the CPU leaves its work to run the interrupt handler.'
			});
		}
	}
	meetings.sort((a, b) => a.time - b.time);
	const used = new Set(dmaRecords.map(laneOf));
	return { cpu, copper, blitter, meetings, refused, copperAt, used };
}

export const activityAt = (activities: Activity[], time: number): Activity | undefined =>
	activities.find(({ start, end }) => time >= start && time < end);

function nameAddress(addr: number, symbols: SymbolInformation[]): string {
	const register = Custom.ByAddr(addr & ~1);
	if(register)
		return register.name;
	const symbol = symbols.find((s) => addr >= s.address + s.base && addr < s.address + s.base + s.size);
	return symbol ? symbol.name : hex(addr, 6);
}

/** Address, with the name of what is there */
export function placeOf(addr: number, symbols: SymbolInformation[]): string {
	const name = nameAddress(addr, symbols), address = hex(addr, 6);
	return name === address ? address : `${name} ${address}`;
}

/** Memory of an address. The slow RAM is on the chip bus as well */
const memoryOf = (addr: number) => addr >= 0xc00000 && addr < 0xd80000 ? ' (slow RAM, on the same bus)' : '';

/** Who uses the bus at a time, and what for */
export function describeSlot(model: IProfileModel, symbols: SymbolInformation[], activities: Activities, time: number): { who: string; text: string } {
	const { type, reg, addr, dat, extra, missing } = model.amiga.dmaRecords[time];
	const register = Custom.ByOffs(reg)?.name ?? hex(reg ?? 0);
	switch(type) {
		case DmaTypes.BITPLANE:
			return { who: 'Bitplanes', text: `read 16 pixels of bitplane ${((reg - customOffset('BPL1DAT')) >> 1) + 1}, at ${hex(addr, 6)}. The beam shows them a moment later.` };
		case DmaTypes.SPRITE: {
			const isControl = /POS|CTL/.test(register);
			return { who: 'Sprites', text: isControl ? `read the position and the height of sprite ${extra}.` : `read the 16 pixels of sprite ${extra} for this line.` };
		}
		case DmaTypes.AUDIO:
			return { who: 'Audio', text: `channel ${extra} reads its next 2 samples.` };
		case DmaTypes.REFRESH:
			return { who: 'Memory refresh', text: 'the memory must be read regularly, or it forgets. 4 slots of each line are kept for that.' };
		case DmaTypes.DISK:
			return { who: 'Disk', text: 'exchanges 2 bytes with the disk drive.' };
		case DmaTypes.COPPER: {
			const instruction = activities.copperAt.get(time);
			if(instruction)
				return { who: 'Copper', text: `reads its next instruction: ${instruction}.` };
			// a read without effect, when its address is loaded again
			if(reg === NO_OP)
				return { who: 'Copper', text: lineOf(time) === 0 ? 'goes back to the start of its list, as for each new picture.' : 'jumps to another list.' };
			if(reg === customOffset('COPINS') || !Custom.ByOffs(reg))
				return { who: 'Copper', text: 'reads the second half of its instruction.' };
			return { who: 'Copper', text: `writes ${hex(dat & 0xffff, 4)} to ${register}.` };
		}
		case DmaTypes.BLITTER: {
			const channel = 'ABCD'[extra & 3];
			const place = nameAddress(addr, symbols);
			return { who: 'Blitter', text: channel === 'D' ? `writes 16 pixels of its result (${place}).` : `reads 16 pixels of its source ${channel} (${place}).` };
		}
		case DmaTypes.CPU: {
			const place = nameAddress(addr, symbols);
			if((reg & 0x1100) === 0x1100)
				return { who: 'CPU', text: `writes to ${place}${memoryOf(addr)}.` };
			return { who: 'CPU', text: extra === 0 ? `reads its next instruction${memoryOf(addr)}.` : `reads ${place}${memoryOf(addr)}.` };
		}
	}
	if(missing)
		return { who: 'Not recorded', text: 'the profiler of this emulator leaves out a part of the slots.' };
	return { who: 'Nobody', text: 'no one asks for the bus: this slot is lost.' };
}

/** The moment that shows the most things at the same time, to start with. pixels: from getScreen */
export function mostInterestingTime(model: IProfileModel, activities: Activities, pixels: Uint8Array): number {
	const line = mostInterestingLine(model, activities, pixels);
	const meeting = activities.meetings.find((m) => lineOf(m.time) === line);
	if(meeting)
		return meeting.time;
	// the pixel made with the most bitplanes, or a sprite
	const row = pixels.subarray(line * LINE * 4, (line + 1) * LINE * 4);
	return timeOf(line, Math.ceil(row.indexOf(row.reduce((a, b) => Math.max(a, b), 0)) / 4));
}

function mostInterestingLine(model: IProfileModel, activities: Activities, pixels: Uint8Array): number {
	let best = 0, bestScore = -1;
	for(let line = 0; line < NR_DMA_REC_VPOS; line++) {
		const records = model.amiga.dmaRecords.slice(timeOf(line, 0), timeOf(line + 1, 0));
		const devices = new Set(records.map(laneOf)).size;
		const meetings = activities.meetings.filter((m) => lineOf(m.time) === line);
		const kinds = new Set(meetings.map((m) => m.kind)).size;
		const score = devices + 2 * kinds + Math.min(meetings.length, 4)
			+ Math.min(new Set(pixels.subarray(line * LINE * 4, (line + 1) * LINE * 4)).size, 8) / 8;
		if(score > bestScore)
			[best, bestScore] = [line, score];
	}
	return best;
}

/** Use of the bus by each device in each line: [line][lane], from 0 to 1. The loops that wait do not count */
export function getMap(model: IProfileModel, activities: Activities): number[][] {
	const waits = new Uint8Array(FRAME);
	for(const { start, end, wait } of activities.cpu) {
		if(wait)
			waits.fill(1, start, end);
	}
	const map: number[][] = [];
	for(let line = 0; line < NR_DMA_REC_VPOS; line++) {
		const lanes = new Array<number>(Lane.bus).fill(0);
		for(let time = timeOf(line, 0); time < Math.min(FRAME, timeOf(line + 1, 0)); time++) {
			const lane = laneOf(model.amiga.dmaRecords[time]);
			if(lane !== undefined && !(lane === Lane.cpu && waits[time]))
				lanes[lane] += 1 / LINE;
		}
		map.push(lanes);
	}
	return map;
}

/** What the beam draws at a time, and where its color comes from. pixels, sources: from getScreen */
export function describePixel(model: IProfileModel, time: number, pixels: Uint8Array, sources: Uint8Array): string {
	const index = pixelIndex(time);
	const line = Math.floor(index / (LINE * 4)), x = index % (LINE * 4);
	if(line >= displayTop && slotOf(time) < BLANKING)
		return 'draws the end of the right border: for the chips, the next line has already started';
	if(line < displayTop || x < displayLeft * 2)
		return 'is off the screen: it goes back to the start of a line or of the picture';
	const color = pixels[index];
	const name = `COLOR${color.toString().padStart(2, '0')}`;
	const source: PixelSource = sources[index];
	if(source === PixelSource.unknown)
		return 'draws something that is not recorded';
	if(source === PixelSource.outsideWindow)
		return 'draws the border, with the background color: COLOR00';
	if(source === PixelSource.noPlanes)
		return 'draws the background color, COLOR00: there is no bitplane here';
	if(source >= PixelSource.sprite01)
		return `draws the sprites ${(source - PixelSource.sprite01) * 2} and ${(source - PixelSource.sprite01) * 2 + 1}, attached: ${name}`;
	if(source >= PixelSource.sprite0)
		return `draws the sprite ${source - PixelSource.sprite0}: ${name}`;
	const first = customOffset('BPL1DAT');
	const planes = new Set(model.amiga.dmaRecords.slice(timeOf(line, 0), timeOf(line + 1, 0))
		.filter(({ type }) => type === DmaTypes.BITPLANE).map(({ reg }) => (reg - first) >> 1)).size;
	const bits = color.toString(2).padStart(planes, '0');
	return planes > 1
		? `draws ${name}: the bits of the bitplanes ${planes} to 1 are ${bits.split('').join(' ')}, that is ${color}`
		: `draws ${name}: the bit of the bitplane is ${bits}`;
}
