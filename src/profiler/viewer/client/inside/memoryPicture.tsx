import { ComponentChildren, FunctionComponent, JSX } from 'preact';
import { useCallback, useEffect, useRef } from 'preact/hooks';
import { Custom } from '../custom';
import { ColorSwap, OcsToAga } from '../dma';
import styles from './inside.module.css';

/** Parts used to show blocks of the memory as pictures: bitplanes, sprites, blits */

export const hex = (value: number, digits: number): string => '$' + (value >>> 0).toString(16).padStart(digits, '0');

/** Index of a register in customRegs */
export const register = (name: string): number => (Custom.ByName(name).adr - 0xdff000) >> 1;

const COLOR00 = register('COLOR00');

/** Color for the pixels of a canvas: 0xAABBGGRR */
export const canvasColor = (customRegs: ArrayLike<number>, color: number): number => (0xff000000 | ColorSwap(OcsToAga(customRegs[COLOR00 + color]))) >>> 0;

export const cssColor = (customRegs: ArrayLike<number>, color: number): string => '#' + OcsToAga(customRegs[COLOR00 + color]).toString(16).padStart(6, '0');

export interface Box { x: number; y: number; width: number; height: number } // in pixels

export const MemoryPicture: FunctionComponent<{
	width: number;
	height: number;
	pixels: Uint32Array; // the transparent ones are gray
	label: string;
	line?: number; // row of the beam
	box?: Box; // current word
	displayWidth?: number;
	onPoint: (x: number, y: number) => void;
}> = ({ width, height, pixels, label, line, box, displayWidth, onPoint }) => {
	const canvas = useRef<HTMLCanvasElement>();
	useEffect(() => {
		const context = canvas.current.getContext('2d');
		const image = context.createImageData(width, height);
		new Uint32Array(image.data.buffer).set(pixels);
		context.putImageData(image, 0, 0);
	}, [pixels, width, height]);
	const onPointer = useCallback((evt: JSX.TargetedPointerEvent<HTMLElement>) => {
		if(!(evt.buttons & 1))
			return;
		const bounds = evt.currentTarget.getBoundingClientRect();
		const place = (value: number, size: number, count: number) => Math.floor(Math.max(0, Math.min(0.9999, value / size)) * count);
		onPoint(place(evt.clientX - bounds.left, bounds.width, width), place(evt.clientY - bounds.top, bounds.height, height));
	}, [onPoint, width, height]);
	const percent = (value: number, size: number) => `${value / size * 100}%`;
	return <div class={styles.plane} style={displayWidth ? { width: displayWidth } : undefined} onPointerDown={onPointer} onPointerMove={onPointer}>
		<canvas ref={canvas} width={width} height={height} style={{ aspectRatio: `${width} / ${height}` }} aria-label={label} />
		{line !== undefined && <i class={styles.planeLine} style={{ top: percent(line + 0.5, height) }} />}
		{box && <i class={styles.planeWord} style={{ top: percent(box.y + box.height / 2, height), left: percent(box.x, width), width: percent(box.width, width) }} />}
	</div>;
};

/** A word of the memory, and the bit of the current pixel */
export const WordBits: FunctionComponent<{ word: number; bit?: number; children?: ComponentChildren }> = ({ word, bit, children }) => {
	const bits = (word & 0xffff).toString(2).padStart(16, '0');
	return <p class={styles.word}>
		<small>{children}</small>{' '}
		{bit === undefined ? <span key="word">{bits}</span> : <span key="bit">{bits.slice(0, bit)}<mark>{bits[bit]}</mark>{bits.slice(bit + 1)}</span>}
	</p>;
};
