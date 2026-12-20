import { FunctionComponent } from 'preact';
import { useMemo } from 'preact/hooks';
import { SymbolInformation } from '../../symbols';
import { BLTCON1Flags } from '../custom';
import { Blit } from '../dma';
import { IProfileModel } from '../model';
import { Activities, activityAt, blitEnd, describeBlit, lineOf, placeOf } from './activity';
import { Bitplanes } from './bitplanes';
import { BlitPicture, D, describeOperation, getBlitBlocks, getBlitPixels, isLine, isUsed } from './blitWords';
import { hex, MemoryPicture, WordBits } from './memoryPicture';
import styles from './inside.module.css';

const MAX_SIZE = 260, MAX_SCALE = 5;

const Picture: FunctionComponent<{
	picture: BlitPicture;
	blit: Blit;
	now: number;
	finished: boolean;
	palette: number[]; // 0xAABBGGRR
	symbols: SymbolInformation[];
	goTo: (time: number) => void;
}> = ({ picture, blit, now, finished, palette, symbols, goTo }) => {
	const { channel, columns, rows, cells, depth } = picture;
	const height = rows / depth, width = columns * 16;
	// last word used
	let current = -1, currentTime = -1, currentWord = 0;
	cells.forEach(({ uses }, i) => {
		for(const { time, dat } of uses) {
			if(time <= now && time > currentTime)
				[current, currentTime, currentWord] = [i, time, dat];
		}
	});

	// only changes when a word is used
	const pixels = useMemo(() => getBlitPixels(picture, blit, palette, finished ? now : currentTime), [picture, finished || currentTime, palette]);

	const name = channel === D ? 'Destination D' : `Source ${'ABC'[channel]}`;
	const shift = channel === 0 ? blit.BLTCON0 >> 12 : channel === 1 ? blit.BLTCON1 >> 12 : 0;
	const modulo = blit.BLTxMOD[channel];
	const notes: string[] = [];
	if(isLine(blit)) {
		notes.push('The part of the bitplane around the line');
	} else {
		if(shift)
			notes.push(`Moved ${shift} pixels to the ${blit.BLTCON1 & BLTCON1Flags.DESC ? 'left' : 'right'} by the blitter`);
		if(modulo)
			notes.push(`${modulo > 0 ? `Jumps over ${modulo}` : `Goes back ${-modulo}`} bytes after each row`);
		if(cells.slice(0, columns).some(({ mask }) => mask !== 0xffff))
			notes.push('In gray: not used (masks of the first and last words)');
	}
	const isCurrent = current >= 0 && !finished;
	return <figure class={styles.block}>
		<figcaption><b>{name}</b> {placeOf(blit.BLTxPT[channel], symbols)}</figcaption>
		<MemoryPicture width={width} height={height} pixels={pixels} displayWidth={Math.max(16, Math.min(MAX_SIZE, width * Math.min(MAX_SCALE, MAX_SIZE / height)))}
			label={`Memory of the ${name.toLowerCase()}`} box={isCurrent ? { x: current % columns * 16, y: Math.floor(current / columns / depth), width: 16, height: 1 } : undefined}
			onPoint={(x, y) => {
				const use = cells[y * depth * columns + (x >> 4)].uses[0];
				if(use)
					goTo(use.time);
			}} />
		{isCurrent && <WordBits word={currentWord}>{hex(cells[current].addr, 6)}</WordBits>}
		{notes.map((note) => <p>{note}</p>)}
	</figure>;
};

/** The blocks of memory that the blitter reads and writes: where the images come from */
export const BlitsView: FunctionComponent<{
	model: IProfileModel;
	now: number;
	activities: Activities;
	bitplanes: Bitplanes | undefined;
	symbols: SymbolInformation[];
	goTo: (time: number) => void;
}> = ({ model, now, activities, bitplanes, symbols, goTo }) => {
	const { blits } = model;
	// the current one, the last one, or the first one
	const index = blits.reduce((found, { cycleStart }, i) => cycleStart <= now ? i : found, 0);
	const blit = blits[index];
	const { pictures, palette } = useMemo(() => {
		if(!blit)
			return { pictures: [], palette: [] };
		return getBlitBlocks(model, index, bitplanes);
	}, [model, index, bitplanes]);
	if(!blit)
		return null;

	const end = blitEnd(blits, index);
	const state = now < blit.cycleStart ? 'It has not started yet' : now < end ? 'It is working' : 'It is finished';
	const operation = describeOperation(blit.BLTCON0 & 0xff);
	const constants = isLine(blit) ? [] : operation.depends.filter((channel) => !isUsed(blit, channel));
	const starter = activityAt(activities.cpu, blit.cycleStart);
	const depth = pictures[0]?.depth ?? 1;
	const fill = blit.BLTCON1 & (BLTCON1Flags.EFE | BLTCON1Flags.IFE);
	const { text } = describeBlit(blit);
	return <details open class={styles.blocks}>
		<summary>The blit in memory</summary>
		<p class={styles.blitChoice}>
			<button type="button" disabled={index === 0} title="Start of the previous blit" aria-label="Start of the previous blit" onClick={() => goTo(blits[index - 1].cycleStart)}>◀</button>
			<button type="button" disabled={index === blits.length - 1} title="Start of the next blit" aria-label="Start of the next blit" onClick={() => goTo(blits[index + 1].cycleStart)}>▶</button>
			<b>Blit {index + 1} of {blits.length}</b>: {text}. Started on line {lineOf(blit.cycleStart)}
			{starter?.text.startsWith('runs ') && `, by ${starter.text.slice('runs '.length)}`}. {state}.
		</p>
		<p>
			{/* elements with a key: preact can leave the old text when a text is replaced by a fragment */}
			{isLine(blit) ? <span key="line">For each pixel of the line, the blitter reads a word of the bitplane, changes one bit, and writes it back.</span>
				: <span key="block">For each bit: <b>D = {operation.text}</b>{fill ? ', then the areas between the bits are filled' : ''}.</span>}
			<span key="notes">
				{constants.map((channel) => ` ${'ABC'[channel]} is always ${hex(blit.BLTxDAT[channel], 4)}: it is not read in the memory.`).join('')
					+ (depth > 1 ? ` The rows of the ${depth} bitplanes are one after the other in memory: here, they are put together to show the colors.` : '')
					+ ' What is not done yet is paler. Click on a picture to go to the moment when the blitter uses a word.'}
			</span>
		</p>
		<div class={styles.planes}>
			{pictures.map((picture) => <Picture key={picture.channel} picture={picture} blit={blit} now={now} finished={now >= end} palette={palette} symbols={symbols} goTo={goTo} />)}
		</div>
	</details>;
};
