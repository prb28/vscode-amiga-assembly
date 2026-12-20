import { FunctionComponent } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import styles from './blitter.module.css';

import { IProfileModel } from '../model';
declare const MODELS: IProfileModel[];

import { CpuCyclesToDmaCycles, SymbolizeAddress } from '../dma';
import { blitEnd, describeBlit } from '../inside/activity';
import { getBitplanes } from '../inside/bitplanes';
import { BlitPicture, D, getBlitBlocks, getBlitPixels } from '../inside/blitWords';

const MAX_WIDTH = 480;

const BlitCanvas: FunctionComponent<{ picture: BlitPicture; pixels: Uint32Array }> = ({ picture, pixels }) => {
	const canvas = useRef<HTMLCanvasElement>();
	const width = picture.columns * 16, height = picture.rows / picture.depth;
	useEffect(() => {
		const context = canvas.current.getContext('2d');
		const image = context.createImageData(width, height);
		new Uint32Array(image.data.buffer).set(pixels);
		context.putImageData(image, 0, 0);
	}, [pixels, width, height]);
	return <canvas ref={canvas} class={styles.picture} width={width} height={height} style={{ width: width * (width * 2 <= MAX_WIDTH ? 2 : 1) }} />;
};

/** The blocks of memory of a blit: the same as in the view Inside the Amiga. time: in DMA cycles */
export const BlitterVis: FunctionComponent<{
	index: number;
	frame: number;
	time: number;
	channels?: number[];
}> = ({ index, frame, time, channels }) => {
	const model = MODELS[frame];
	const blit = model.blits[index];
	const { pictures, palette } = useMemo(() => getBlitBlocks(model, index, getBitplanes(model)), [model, index]);
	const state = Math.max(blit.cycleStart, Math.min(time, blitEnd(model.blits, index)));
	const pixels = useMemo(() => pictures.map((picture) => getBlitPixels(picture, blit, palette, state)), [pictures, palette, state]);
	return <>{pictures.map((picture, i) => (!channels || channels.includes(picture.channel)) && <figure class={styles.block}>
		<figcaption>{picture.channel === D ? 'Destination D' : `Source ${'ABC'[picture.channel]}`} {SymbolizeAddress(blit.BLTxPT[picture.channel], model.amiga, MODELS[0].base)}</figcaption>
		<BlitCanvas picture={picture} pixels={pixels[i]} />
	</figure>)}</>;
};

export const BlitterList: FunctionComponent<{
	frame: number;
	time: number;
}> = ({ frame, time }) => {
	const blits = MODELS[frame].blits;
	const containerRef = useRef<HTMLDivElement>();

	// get blit that is executing at 'time'. The whole frame until the time cursor is moved
	const dmaTime = time === 0 ? MODELS[frame].amiga.dmaRecords.length : CpuCyclesToDmaCycles(time);
	const curBlit = blits.findIndex(({ cycleStart }, i) => cycleStart <= dmaTime && blitEnd(blits, i) > dmaTime);

	useEffect(() => {
		if(blits.length === 0 || !containerRef.current || curBlit === -1)
			return;

		// no smooth scrolling here, 2 at the same time don't work (copper is also smooth scrolling)
		containerRef.current.children[Math.max(0, curBlit)].scrollIntoView({ behavior: 'auto', block: 'center' });
	}, [curBlit, containerRef.current]);

	if(!blits.length)
		return <p>No blit starts in this frame.</p>;

	return (<div ref={containerRef} class={styles.container}>
		{blits.map((blit, i) => <div class={`${styles.blit} ${i === curBlit ? styles.cur : blit.cycleStart <= dmaTime ? styles.past : styles.future}`}>
			<div>Blit {i + 1}, line {blit.vposStart}, slot {blit.hposStart}: {describeBlit(blit).text}</div>
			<BlitterVis key={`${frame}-${i}`} index={i} frame={frame} time={dmaTime} />
		</div>)}
	</div>);
};
