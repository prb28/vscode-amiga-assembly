import { FunctionComponent } from 'preact';
import { useMemo } from 'preact/hooks';
import { SymbolInformation } from '../../symbols';
import { DmaTypes, getCpuCustomWrite, GetCustomRegsAfterDma } from '../dma';
import { IProfileModel } from '../model';
import { PixelSource } from '../screen';
import { LINE, lineOf, pixelIndex, placeOf, timeOf } from './activity';
import { canvasColor, cssColor, hex, MemoryPicture, register, WordBits } from './memoryPicture';
import styles from './inside.module.css';

const SPR0POS = register('SPR0POS');
const SPRITES = 8;
const REGISTERS = 4; // of a sprite: POS, CTL, DATA, DATB
const MAX_IMAGES = 16;
const SCALE = 6;

interface Row { addr: number; low?: number; high?: number } // the two words: DATA, then DATB

/** Image of a sprite channel. A channel shows several ones when it is used again further down the screen */
export interface SpriteImage {
	channel: number;
	start: number; // address, with the two words of the position
	first: number; // line
	x: number; // in pixels of low resolution from the strobe
	rows: Row[]; // some can be missing with FS-UAE
	attached: boolean;
}

/** Horizontal position of a sprite, in pixels of low resolution from the strobe */
const positionOf = (customRegs: number[], channel: number) => {
	const index = SPR0POS + channel * REGISTERS;
	return (customRegs[index] & 0xff) << 1 | (customRegs[index + 1] & 1);
};

/** The images that the DMA of the sprites has read in this frame */
export function getSpriteImages(model: IProfileModel): SpriteImage[] {
	const images: SpriteImage[] = [];
	const current: SpriteImage[] = [];
	const customRegs = model.amiga.customRegs.slice();
	model.amiga.dmaRecords.forEach((record, time) => {
		const { type, addr } = record;
		const { reg, dat } = getCpuCustomWrite(record) ?? record;
		const index = (reg >> 1) - SPR0POS;
		if(!(index >= 0 && index < SPRITES * REGISTERS))
			return;
		customRegs[reg >> 1] = dat;
		if(type !== DmaTypes.SPRITE)
			return;
		const channel = Math.floor(index / REGISTERS), word = index % REGISTERS;
		if(word < 2) {
			current[channel] = undefined;
			return;
		}
		const line = lineOf(time);
		const rowAddr = word === 2 ? addr : addr - 2;
		let image = current[channel];
		// 4 bytes for each line. If not, the words of the position were not recorded
		if(!image || rowAddr !== image.start + 4 + (line - image.first) * 4) {
			image = current[channel] = {
				channel, start: rowAddr - 4, first: line, x: positionOf(customRegs, channel), rows: [],
				attached: (customRegs[SPR0POS + (channel | 1) * REGISTERS + 1] & 0x80) !== 0, // the odd one has the bit
			};
			images.push(image);
		}
		const row = image.rows[line - image.first] ??= { addr: rowAddr };
		if(word === 2)
			row.low = dat & 0xffff;
		else
			row.high = dat & 0xffff;
	});
	return images.sort((a, b) => a.channel - b.channel || a.first - b.first);
}

/** Pixel of a sprite that is under the beam, from 0 to 15 */
export function spriteBit(customRegs: number[], channel: number, time: number): number | undefined {
	const bit = (pixelIndex(time) % (LINE * 4) >> 1) - positionOf(customRegs, channel);
	return bit >= 0 && bit < 16 ? bit : undefined;
}

export const isComplete = (row: Row | undefined): boolean => row !== undefined && row.low !== undefined && row.high !== undefined;
export const spriteNumber = ({ high, low }: Row, bit: number): number => ((high >> (15 - bit)) & 1) << 1 | ((low >> (15 - bit)) & 1);

const Sprite: FunctionComponent<{
	image: SpriteImage;
	now: number;
	customRegs: number[];
	source: PixelSource;
	symbols: SymbolInformation[];
	goTo: (time: number) => void;
}> = ({ image, now, customRegs, source, symbols, goTo }) => {
	const { channel, rows, first, start, attached, x: position } = image;
	const firstColor = 16 + (channel >> 1) * 4;
	const colors = [1, 2, 3].map((i) => canvasColor(customRegs, firstColor + i));
	const pixels = useMemo(() => {
		const result = new Uint32Array(16 * rows.length);
		rows.forEach((row, y) => {
			for(let bit = 0; bit < 16 && isComplete(row); bit++) {
				const number = spriteNumber(row, bit);
				if(number) // the color of attached sprites needs the bits of both: only the shape here
					result[y * 16 + bit] = attached ? 0xffffffff : colors[number - 1];
			}
		});
		return result;
	}, [image, ...colors]);

	const y = Math.floor(pixelIndex(now) / (LINE * 4)) - first;
	const row = rows[y];
	const bit = isComplete(row) ? spriteBit(customRegs, channel, now) : undefined;
	const number = bit === undefined ? 0 : spriteNumber(row, bit);
	const isDrawn = source === PixelSource.sprite0 + channel;
	return <figure class={styles.block}>
		<figcaption><b>Sprite {channel}</b> {placeOf(start, symbols)}</figcaption>
		<MemoryPicture width={16} height={rows.length} displayWidth={16 * SCALE} pixels={pixels} label={`Image of the sprite ${channel}`}
			line={y >= 0 && y < rows.length ? y : undefined} box={bit !== undefined ? { x: bit, y, width: 1, height: 1 } : undefined}
			onPoint={(x, line) => goTo(timeOf(first + line, Math.max(Math.ceil(position / 2), (position + x) >> 1)))} />
		<p>Lines {first} to {first + rows.length - 1}</p>
		{isComplete(row) && <>
			<WordBits word={row.low} bit={bit}>{hex(row.addr, 6)}</WordBits>
			<WordBits word={row.high} bit={bit}>{hex(row.addr + 2, 6)}</WordBits>
		</>}
		{bit !== undefined && !attached && <p>
			<code>{number >> 1} {number & 1}</code> = {number}: {number === 0 ? <span key="none">transparent</span> : <span key="color">
				<span class={styles.pixel} style={{ background: cssColor(customRegs, firstColor + number) }} /> COLOR{firstColor + number}{!isDrawn && ', hidden'}
			</span>}
		</p>}
		{attached && <p>Attached to the sprite {channel ^ 1}: 4 bits, 15 colors</p>}
	</figure>;
};

/** The sprites in the memory, and the bits that make the pixel under the beam */
export const SpritesView: FunctionComponent<{
	model: IProfileModel;
	now: number;
	sources: Uint8Array; // from getScreen
	symbols: SymbolInformation[];
	goTo: (time: number) => void;
}> = ({ model, now, sources, symbols, goTo }) => {
	const images = useMemo(() => getSpriteImages(model), [model]);
	const customRegs = useMemo(() => GetCustomRegsAfterDma(model.amiga.customRegs, model.amiga.dmaRecords, now), [model, now]);
	if(!images.length)
		return null;
	return <details open class={styles.blocks}>
		<summary>The sprites in memory</summary>
		<p>
			A sprite is a block of memory: 2 words for its position, then 2 words for each line. For each of the 16 pixels, a bit of the second word and
			a bit of the first one make a number: 1 to 3 are colors, 0 is transparent (gray here). To move a sprite, the program only changes its position:
			the image stays where it is. Click on a sprite to move the beam.
		</p>
		<div class={styles.planes}>
			{images.slice(0, MAX_IMAGES).map((image) => <Sprite key={`${image.channel}-${image.first}`} image={image} now={now} customRegs={customRegs}
				source={sources[pixelIndex(now)]} symbols={symbols} goTo={goTo} />)}
		</div>
		{images.length > MAX_IMAGES && <p>And {images.length - MAX_IMAGES} other images.</p>}
	</details>;
};
