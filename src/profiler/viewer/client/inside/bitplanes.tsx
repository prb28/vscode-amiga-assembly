import { FunctionComponent } from 'preact';
import { useCallback, useMemo } from 'preact/hooks';
import { SymbolInformation } from '../../symbols';
import { BPLCON0Flags } from '../custom';
import { DmaTypes, GetCustomRegsAfterDma, NR_DMA_REC_VPOS } from '../dma';
import { IProfileModel } from '../model';
import { PixelSource } from '../screen';
import { ICpuProfileRaw } from '../types';
import { LINE, lineOf, pixelIndex, placeOf, slotOf, timeOf } from './activity';
import { cssColor, hex, MemoryPicture, register, WordBits } from './memoryPicture';
import { describeWriter, findWriter, Write } from './writers';
import styles from './inside.module.css';

declare const MODELS: IProfileModel[];
declare const PROFILES: ICpuProfileRaw[];

const BPL1DAT = register('BPL1DAT') << 1;
const BPLCON0 = register('BPLCON0');
const BPLCON1 = register('BPLCON1');
const MAX_PALETTE_PLANES = 5; // 6 bitplanes: half-bright or HAM, the number is not only the one of a color

interface Word { time: number; addr: number; dat: number }

export interface Bitplanes {
	words: Word[][][]; // [bitplane][line][column]: the words read by the DMA. FS-UAE does not record all of them
	start: number; // slot of the first word of the bitplane 1
	periods: number[]; // slots between two words, for each line: 8, or 4 in high resolution
	first: number; // lines of the picture
	last: number;
	width: number; // words in a line
	interleaved: boolean; // a line of the other bitplanes between two lines of a bitplane
}

/** The bitplanes of the frame, as the DMA has read them in the memory */
export function getBitplanes(model: IProfileModel): Bitplanes | undefined {
	const words: Word[][][] = [];
	let first = NR_DMA_REC_VPOS, last = -1, width = 0;
	model.amiga.dmaRecords.forEach(({ type, reg, addr, dat }, time) => {
		if(type !== DmaTypes.BITPLANE)
			return;
		const plane = (reg - BPL1DAT) >> 1, line = lineOf(time);
		const row = (words[plane] ??= [])[line] ??= [];
		row.push({ time, addr, dat: dat & 0xffff });
		first = Math.min(first, line);
		last = Math.max(last, line);
	});
	if(last < 0)
		return undefined;
	const periods: number[] = [];
	const starts: number[] = [];
	for(let plane = 0; plane < words.length; plane++) {
		words[plane] ??= [];
		starts[plane] = LINE;
		words[plane].forEach((row, line) => {
			starts[plane] = Math.min(starts[plane], slotOf(row[0].time));
			for(let i = 1; i < row.length; i++)
				periods[line] = Math.min(periods[line] ?? 8, row[i].time - row[i - 1].time);
		});
		// the column comes from the slot, as some words can be missing
		words[plane] = words[plane].map((row, line) => {
			const columns: Word[] = [];
			for(const word of row)
				columns[Math.floor((slotOf(word.time) - starts[plane]) / (periods[line] ?? 8))] = word;
			width = Math.max(width, columns.length);
			return columns;
		});
	}
	const interleaved = words.length > 1 && words[0].some((row, y) => row[0] && words[0][y + 1]?.[0]?.addr - row[0].addr === width * 2 * words.length);
	return { words, start: starts[0], periods, first, last, width, interleaved };
}

/**
 * Word and bit of each bitplane that make the pixel drawn at a time. The words wait in the chips until the one of
 * the bitplane 1, that is read last: the 16 pixels are drawn from the next slot
 */
export function findBits(bitplanes: Bitplanes, customRegs: number[], time: number): ({ column: number; word: Word; bit: number } | undefined)[] {
	const line = lineOf(time);
	const hires = (customRegs[BPLCON0] & BPLCON0Flags.HIRES) !== 0;
	const pixelsPerSlot = hires ? 4 : 2;
	const period = bitplanes.periods[line] ?? 8;
	const slot = slotOf(time) - bitplanes.start - 1;
	const column = Math.min(Math.floor(slot / period), bitplanes.width - 1);
	return bitplanes.words.map((lines, plane) => {
		if(slot < 0)
			return undefined;
		const scroll = ((customRegs[BPLCON1] >> (plane & 1 ? 4 : 0)) & 15) * (hires ? 2 : 1);
		const inWord = (slot - column * period) * pixelsPerSlot;
		const position = column * 16 + inWord - scroll;
		const word = lines[line]?.[position >> 4];
		return position >= 0 && word && inWord < 16 + scroll
			? { column: position >> 4, word, bit: position & 15 } : undefined;
	});
}

const Plane: FunctionComponent<{
	bitplanes: Bitplanes;
	plane: number;
	line: number;
	found: ReturnType<typeof findBits>[number];
	onPoint: (x: number, y: number) => void;
}> = ({ bitplanes, plane, line, found, onPoint }) => {
	const { words, first, last, width } = bitplanes;
	const height = last - first + 1;
	const pixels = useMemo(() => {
		const result = new Uint32Array(width * 16 * height);
		words[plane].forEach((row, y) => row.forEach(({ dat }, column) => {
			for(let i = 0; i < 16; i++)
				result[(y - first) * width * 16 + column * 16 + i] = dat & (0x8000 >> i) ? 0xffffffff : 0xff000000;
		}));
		return result;
	}, [bitplanes, plane]);

	const start = words[plane][first]?.[0]?.addr;
	return <figure>
		<figcaption><b>Bitplane {plane + 1}</b>{start !== undefined && ` from ${hex(start, 6)}`}</figcaption>
		<MemoryPicture width={width * 16} height={height} pixels={pixels} label={`Bits of the bitplane ${plane + 1}`}
			line={line >= first && line <= last ? line - first : undefined}
			box={found && { x: found.column * 16, y: line - first, width: 16, height: 1 }} onPoint={onPoint} />
		{found ? <WordBits word={found.word.dat} bit={found.bit}>{hex(found.word.addr, 6)}</WordBits>
			: <p class={styles.word}><small>no pixel from the bitplanes here</small></p>}
	</figure>;
};

interface Writer { planes: number[]; write?: Write; text: string }

/** Who wrote the words under the beam, in this frame or before. The bitplanes written by the same one are together */
function getWriters(frame: number, symbols: SymbolInformation[], words: (Word | undefined)[]): Writer[] {
	const writers: Writer[] = [];
	words.forEach((word, plane) => {
		if(!word)
			return;
		const write = findWriter(MODELS, frame, word);
		let text: string;
		if(!write)
			text = PROFILES.length > 1 ? 'written before the first frame of the capture' : 'written before this frame. Capture several frames to see by what';
		else if(!write.known)
			text = 'written by an access that is not recorded';
		else
			text = describeWriter(MODELS[write.frame], write.time, symbols);
		const same = writers.find((writer) => writer.text === text && writer.write?.frame === write?.frame);
		if(same)
			same.planes.push(plane + 1);
		else
			writers.push({ planes: [plane + 1], write: write?.known ? write : undefined, text });
	});
	return writers;
}

/** Place of a write, from the frame that is shown */
const placeOfWrite = (write: Write, frame: number): string =>
	`${write.frame === frame ? '' : `in frame ${write.frame + 1}, ${frame - write.frame === 1 ? 'the previous one' : `${frame - write.frame} frames before`}, `}on line ${lineOf(write.time)}`;

/** The bitplanes in the memory, and how their bits make the color that the beam draws */
export const BitplanesView: FunctionComponent<{
	frame: number;
	bitplanes: Bitplanes | undefined;
	now: number;
	symbols: SymbolInformation[];
	sources: Uint8Array; // from getScreen
	goTo: (time: number) => void;
	goToFrame: (frame: number, time: number) => void;
}> = ({ frame, bitplanes, now, symbols, sources, goTo, goToFrame }) => {
	const model = MODELS[frame];
	const customRegs = useMemo(() => GetCustomRegsAfterDma(model.amiga.customRegs, model.amiga.dmaRecords, now), [model, now]);
	const onPoint = useCallback((x: number, y: number) => {
		const line = bitplanes.first + y;
		const hires = (customRegs[BPLCON0] & BPLCON0Flags.HIRES) !== 0;
		goTo(timeOf(line, bitplanes.start + 1 + (x >> 4) * (bitplanes.periods[line] ?? 8) + ((x & 15) >> (hires ? 2 : 1))));
	}, [bitplanes, customRegs, goTo]);
	if(!bitplanes)
		return null;

	const { words, first, last, width, interleaved } = bitplanes;
	const line = lineOf(now);
	const source: PixelSource = sources[pixelIndex(now)];
	const inWindow = source !== PixelSource.outsideWindow && source !== PixelSource.unknown && source !== PixelSource.noPlanes;
	const found = inWindow ? findBits(bitplanes, customRegs, now) : words.map(() => undefined);
	const depth = words.length;
	const complete = found.every((f) => f);
	const bits = found.map((f) => f ? (f.word.dat >> (15 - f.bit)) & 1 : 0);
	const number = bits.reduce((sum, bit, plane) => sum | bit << plane, 0);
	const writers = getWriters(frame, symbols, found.map((f) => f?.word));

	const isSprite = source >= PixelSource.sprite0 && source <= PixelSource.sprite67;
	return <details open class={styles.blocks}>
		<summary>The bitplanes in memory</summary>
		<p>
			A bitplane is a block of memory with one bit for each pixel: {width * 2} bytes for a line, {last - first + 1} lines.
			{depth > 1 ? ' The bits at the same place in all the bitplanes make the number of the color.' : ' The bit is the number of the color.'}
			{interleaved && ' They are interleaved here: in memory, the same line of the other bitplanes follows each line.'}
			{' '}Click on a bitplane to move the beam.
		</p>
		<div class={styles.planes}>
			{words.map((_, plane) => <Plane bitplanes={bitplanes} plane={plane} line={line} found={found[plane]} onPoint={onPoint} />)}
			{depth <= MAX_PALETTE_PLANES && <figure class={styles.palette}>
				<figcaption><b>Color of the pixel</b></figcaption>
				<ol style={{ gridTemplateColumns: `repeat(${depth > 3 ? 4 : 2}, max-content)` }}>
					{Array.from({ length: 1 << depth }, (_, i) => <li class={complete && i === number ? styles.current : undefined}>
						<span class={styles.pixel} style={{ background: cssColor(customRegs, i) }} />
						<code>{i.toString(2).padStart(depth, '0')}</code> {i}
					</li>)}
				</ol>
				<p>{!complete ? <span key="none">The beam is not on the bitplanes.</span>
					: <span key="bits">{depth > 1 ? `Bitplanes ${depth} to 1: ` : 'Bit: '}<code>{bits.slice().reverse().join(' ')}</code>{depth > 1 && ` = ${number}`}{isSprite && '. A sprite is in front.'}</span>}</p>
			</figure>}
		</div>
		{writers.length > 0 && <>
			<h3>Where the bits of this pixel come from</h3>
			<ul class={styles.writers}>
				{writers.map(({ planes, write, text }) => <li>
					{depth > 1 && <b>Bitplane{planes.length > 1 ? 's' : ''} {planes.join(', ')}: </b>}{text}
					{write && <span key="time">, {placeOfWrite(write, frame)} <button type="button" onClick={() => goToFrame(write.frame, write.time)}>Go to this moment</button></span>}
				</li>)}
			</ul>
		</>}
	</details>;
};
