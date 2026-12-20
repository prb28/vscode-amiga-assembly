import { FunctionComponent, JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import '../styles.css';
import styles from './resources.module.css';

import { IProfileModel } from '../model';
declare const MODELS: IProfileModel[];

import { Custom } from '../custom';
import { GetMemoryAfterDma, GetPaletteFromCustomRegs, IScreen, GetScreenFromCopper, GetPaletteFromMemory, GetPaletteFromCopper, NR_DMA_REC_VPOS, NR_DMA_REC_HPOS, GetCustomRegsAfterDma, CpuCyclesToDmaCycles, DmaCyclesToCpuCycles, GetColorCss, ScreenType, ColorSwap } from '../dma';
import { getSprites } from '../sprites';
import { countWrites, getBlitRects, getOverdraw } from '../overlay';
import { GfxResourceType, GfxResource, GfxResourceFlags } from '../../backend/profile_types';
import { createPortal } from 'preact/compat';

import { DropdownComponent, DropdownOptionProps } from '../dropdown';
import '../dropdown.css';

import { IZoomProps, ZoomCanvas } from './zoomcanvas';
import create from 'zustand';

// 0xRRGGBB, for 1, 2, 3, 4 and 5 or more writes: from cold to hot
const overdrawColors = [0x00ccff, 0x00ff66, 0xccff00, 0xff9900, 0xff0000];

interface ScreenZoomProps extends IZoomProps {
	screen: IScreen;
	mask?: IScreen;
	getPixel: (scr: IScreen, x: number, y: number) => number;
}

const ScreenZoomInfo: FunctionComponent<ScreenZoomProps> = (props: ScreenZoomProps) => {
	if(props.x !== undefined && props.y !== undefined) {
		const color = props.getPixel(props.screen, props.x, props.y);
		const mask = props.mask ? props.getPixel(props.mask, props.x, props.y) : undefined;
		return <div>
			<dl>
				<dt>Pos</dt>
				<dd>X:{props.x} Y:{props.y}</dd>
				{color !== undefined && <>
					<dt>Color</dt>
					<dd>{color} ${color.toString(16).padStart(2, '0')} %{color.toString(2).padStart(props.screen.planes.length, '0')}</dd>
					{mask !== undefined && <>
						<dt>Mask</dt>
						<dd>{mask} ${mask.toString(16).padStart(2, '0')} %{mask.toString(2).padStart(props.mask.planes.length, '0')}</dd>
					</>}
				</>}
			</dl>
		</div>;
	}
	return <div />;
};

export const Screen: FunctionComponent<{
	screen: IScreen;
	mask?: IScreen;
	palette?: number[];
	flags?: GfxResourceFlags;
	scale?: number;
	useZoom?: boolean;
	frame: number;
	time: number;
	overlay?: string;
}> = ({ screen, mask, palette, flags = 0, scale = 2, useZoom = true, frame, time, overlay = '' }) => {
	const canvas = useRef<HTMLCanvasElement>();
	const canvasScaleX = screen.hires ? scale / 2 : scale;
	const canvasScaleY = scale;
	const canvasWidth = screen.width * canvasScaleX;
	const canvasHeight = screen.height * canvasScaleY;

	const zoomCanvasScale = 8;
	const zoomCanvasWidth = 144;
	const zoomCanvasHeight = 144;

	const overdrawCanvas = useRef<HTMLCanvasElement>();

	const memory = useMemo(() => GetMemoryAfterDma(MODELS[frame].memory, MODELS[frame].amiga.dmaRecords, CpuCyclesToDmaCycles(time)), [time, frame]);

	const getPixel = useMemo(() => (scr: IScreen, x: number, y: number): number => {
		let pixel = 0;
		for (let p = 0; p < scr.planes.length; p++) {
			const addr = scr.planes[p] + y * (scr.width / 8 + scr.modulos[p & 1]) + Math.floor(x / 8);
			const raw = memory.readByte(addr);
			if (raw & (1 << (7 - (x & 7))))
				pixel |= 1 << p;
		}
		return pixel;
	}, [memory]);

	useEffect(() => { // screen
		const context = canvas.current?.getContext('2d');
		const imgData = context.createImageData(canvasWidth, canvasHeight);
		const data = new Uint32Array(imgData.data.buffer);
		const putPixel = (x: number, y: number, color: number) => {
			for (let yy = 0; yy < canvasScaleY; yy++) {
				for (let xx = 0; xx < canvasScaleX; xx++) {
					const offset = (((y * canvasScaleY + yy) * canvasWidth) + x * canvasScaleX + xx);
					data[offset] = color;
				}
			}
		};
		const planes = [...screen.planes];
		const maskPlanes = [...mask?.planes ?? []];
		for (let y = 0; y < screen.height; y++) {
			let prevColor = 0xff000000; // 0xAABBGGRR
			for (let x = 0; x < screen.width / 16; x++) {
				for (let i = 0; i < 16; i++) {
					let pixel = 0;
					let pixelMask = 0xffff;
					for (let p = 0; p < planes.length; p++) {
						const addr = planes[p] + x * 2;
						const raw = memory.readWord(addr);
						if ((raw & (1 << (15 - i))))
							pixel |= 1 << p;
					}
					if (mask) {
						for (let p = 0; p < maskPlanes.length; p++) {
							const addr = maskPlanes[p] + x * 2;
							const raw = memory.readWord(addr);
							if ((raw & (1 << (15 - i))))
								pixelMask |= 1 << p;
						}
						pixel &= pixelMask;
						putPixel(x * 16 + i, y, pixel ? ColorSwap(palette[pixel]) : 0); // color 0 is transparent
					} else if(screen.type === ScreenType.sprite) {
						putPixel(x * 16 + i, y, pixel ? ColorSwap(palette[screen.paletteBase + pixel]) : 0);
					} else {
						if(flags & GfxResourceFlags.bitmap_ham) {
							let color = palette[0]; // 0xAABBGGRR
							switch(pixel >> 4) {
							case 0: // set
								color = palette[pixel & 0xf];
								break;
							case 1: // modify blue
								color = (prevColor & ~0xff0000) | ((((pixel & 0xf) << 4) | (pixel & 0xf)) << 16);
								break;
							case 3: // modify green
								color = (prevColor & ~0x00ff00) | ((((pixel & 0xf) << 4) | (pixel & 0xf)) << 8);
								break;
							case 2: // modify red
								color = (prevColor & ~0x0000ff) | ((((pixel & 0xf) << 4) | (pixel & 0xf)) << 0);
								break;
							}
							putPixel(x * 16 + i, y, color);
							prevColor = color;
						} else {
							putPixel(x * 16 + i, y, ColorSwap(palette[pixel]));
						}
					}
				}
			}
			for (let p = 0; p < planes.length; p++) {
				planes[p] += screen.width / 8 + screen.modulos[p & 1];
			}
			if (mask) {
				for (let p = 0; p < maskPlanes.length; p++) {
					maskPlanes[p] += mask.width / 8 + mask.modulos[p & 1];
				}
			}
		}
		context.putImageData(imgData, 0, 0);
	}, [canvas.current, scale, screen, palette, mask, frame, time]);

	useEffect(() => { // overdraw
		if(overlay !== 'overdraw')
			return;

		const context = overdrawCanvas.current?.getContext('2d');
		const imgData = context.createImageData(canvasWidth, canvasHeight);
		const data = new Uint32Array(imgData.data.buffer);

		const overdrawWidth = screen.width / 8;
		const overdrawHeight = screen.height;
		const overdraw = getOverdraw(screen, MODELS[frame].amiga.dmaRecords, CpuCyclesToDmaCycles(time));
		const put8Pixels = (x: number, y: number, color: number) => {
			for (let yy = 0; yy < canvasScaleY; yy++) {
				for (let xx = 0; xx < canvasScaleX * 8; xx++) {
					const offset = (((y * canvasScaleY + yy) * canvasWidth) + x * canvasScaleX + xx);
					data[offset] = color;
				}
			}
		};

		for (let y = 0; y < overdrawHeight; y++) {
			for (let x = 0; x < overdrawWidth; x++) {
				const count = overdraw[y * overdrawWidth + x];
				if(count)
					put8Pixels(x * 8, y, (0xa0000000 | ColorSwap(overdrawColors[Math.min(count, overdrawColors.length) - 1])) >>> 0);
			}
		}

		context.putImageData(imgData, 0, 0);
	}, [overdrawCanvas.current, scale, screen, frame, time, overlay]);

	const blitRects = useMemo(() => overlay === 'blitrects' ? getBlitRects(screen, MODELS[frame].blits, MODELS[frame].amiga.dmaRecords, CpuCyclesToDmaCycles(time)) : [],
		[screen, frame, time, overlay]);

	return <>
		<div class={styles.screen}>
			<canvas ref={canvas} width={canvasWidth} height={canvasHeight} class={styles.screen_canvas} data-canvasScaleX={canvasScaleX} data-canvasScaleY={canvasScaleY} />
			{overlay === 'overdraw' && <canvas class={styles.overdraw_canvas} ref={overdrawCanvas} width={canvasWidth} height={canvasHeight} />}
			{blitRects.map((blitRect) =>
				<div class={blitRect.active ? styles.blitrect_active : styles.blitrect}
					style={{ left: blitRect.left * canvasScaleX, top: blitRect.top * canvasScaleY, width: blitRect.width * canvasScaleX, height: blitRect.height * canvasScaleY }} />
			)}
			{useZoom && <ZoomCanvas canvas={canvas} scale={zoomCanvasScale} width={zoomCanvasWidth} height={zoomCanvasHeight} infoWidth={150} infoHeight={190} ZoomInfo={ScreenZoomInfo} zoomExtraProps={{ screen, mask, getPixel }} />}
		</div>
	</>;
};

interface GfxResourceWithPayload {
	resource: GfxResource;
	frame: number;
	screen?: IScreen;
	mask?: IScreen;
	palette?: number[];
}

const GfxResourceItem: FunctionComponent<DropdownOptionProps<GfxResourceWithPayload>> = ({ option, placeholder }) => {
	const resource = option.resource;

	const [hover, setHover] = useState<{ x: number; y: number }>({ x: -1, y: -1 });

	const onMouseEnter = (evt: JSX.TargetedMouseEvent<HTMLDivElement>) => {
		const rect = evt.currentTarget.parentElement.parentElement.getBoundingClientRect();
		setHover({ x: rect.right + 5, y: rect.top + 5 });
	};
	const onMouseLeave = () => {
		setHover({ x: -1, y: -1 });
	};

	return (<>
		<div class={placeholder ? styles.gfxresource_brief : styles.gfxresource} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
			<dt>{resource.name}</dt>
			<dd>
				{resource.bitmap && (<>
					{resource.bitmap.width}x{resource.bitmap.height}x{resource.bitmap.numPlanes}
					&nbsp;
					{resource.flags & GfxResourceFlags.bitmap_interleaved ? 'I' : ''}
					{resource.flags & GfxResourceFlags.bitmap_masked ? 'M' : ''}
					{resource.flags & GfxResourceFlags.bitmap_ham ? 'H' : ''}
				</>)}
				{resource.type === GfxResourceType.palette && (<>
					<div class={styles.palette}>
						{option.palette.slice(0, option.palette.length >>> 1).map((p) => <div style={{ backgroundColor: GetColorCss(p) }} />)}
					</div>
				</>)}
			</dd>
			<dd class={styles.right}>{resource.size ? (resource.size.toLocaleString(undefined, { maximumFractionDigits: 0 }) + 'b') : ''}</dd>
			<dd class={styles.fixed}>{resource.address ? ('$' + resource.address.toString(16).padStart(8, '0')) : ''}</dd>
		</div>
		{(!placeholder && hover.x >= 0 && resource.bitmap) && createPortal(<div class={styles.tooltip} style={{ lineHeight: 0, left: hover.x, top: hover.y, bottom: 'initial' }}>
			<Screen screen={option.screen} palette={GetPaletteFromCustomRegs(new Uint16Array(MODELS[option.frame].amiga.customRegs))} flags={option.resource.flags} scale={option.screen.type === ScreenType.sprite ? 4 : 1} useZoom={false} time={0} frame={option.frame} />
		</div>, document.body)}
	</>);
};

// do not move into 'CopperList' otherwise the Dropdown will be recreated on every render
class GfxResourceDropdown extends DropdownComponent<GfxResourceWithPayload> {
	public static defaultProps = { optionComponent: GfxResourceItem, menuClassName: styles.gfxresource_menu, ...DropdownComponent.defaultProps };
}

/** Start of the name of the screens found in the copper lists */
const COPPER_SCREEN = '*Copper';

// store state because component will get unmounted when tab switches
interface IState {
	bitmap?: GfxResourceWithPayload;
	palette?: GfxResourceWithPayload;
	overlay?: string;
}
const useStore = create<IState>(() => ({}));

export const GfxResourcesView: FunctionComponent<{
	frame: number;
	time: number;
}> = ({ frame, time }) => {
	const copper = MODELS[frame].copper;
	// the memory, the palette and the overlays at the time cursor: at the end of the frame until it is moved
	const shownTime = time === 0 ? DmaCyclesToCpuCycles(NR_DMA_REC_HPOS * NR_DMA_REC_VPOS) : time;
	const bitmaps = useMemo(() => {
		const bitmaps: GfxResourceWithPayload[] = [];
		MODELS[frame].amiga.gfxResources.filter((r) => r.type === GfxResourceType.bitmap).sort((a, b) => a.name.localeCompare(b.name)).forEach((resource) => {
			const width = resource.bitmap.width;
			const height = resource.bitmap.height;
			const modulos = [];
			const planes: number[] = [];
			if (resource.flags & GfxResourceFlags.bitmap_interleaved) {
				const moduloScale = (resource.flags & GfxResourceFlags.bitmap_masked) ? 2 : 1;
				for (let p = 0; p < resource.bitmap.numPlanes; p++)
					planes.push(resource.address + p * width / 8 * moduloScale);
				const modulo = (width / 8) * (resource.bitmap.numPlanes * moduloScale - 1);
				modulos.push(modulo, modulo);
			} else {
				for (let p = 0; p < resource.bitmap.numPlanes; p++)
					planes.push(resource.address + p * width / 8 * height);
				modulos.push(0, 0);
			}
			const screen: IScreen = { type: ScreenType.normal, width, height, planes, modulos, hires: false, ham: false };
			let mask: IScreen;
			if (resource.flags & GfxResourceFlags.bitmap_masked) {
				const maskPlanes = [...planes];
				if (resource.flags & GfxResourceFlags.bitmap_interleaved) {
					for (let p = 0; p < resource.bitmap.numPlanes; p++)
						maskPlanes[p] += width / 8;
				} else {
					// ??? does this make sense ?? not tested
					for (let p = 0; p < resource.bitmap.numPlanes; p++)
						maskPlanes[p] += width / 8 * height;
				}
				mask = { type: ScreenType.normal, width, height, planes: maskPlanes, modulos, hires: false, ham: false };
			}
			bitmaps.push({ resource, frame, screen, mask });
		});
		const copperScreens: { screen: IScreen; frames: number[] }[] = [];
		// dupecheck copper screens from all frames, the one of the current frame is the first of the list
		const addCopperScreen = (i: number) => {
			if(MODELS[i].copper) {
				const copperScreen = GetScreenFromCopper(MODELS[i].copper, MODELS[0].amiga.chipsetFlags);
				if(!copperScreen.planes.length)
					return; // a picture made of the background color only
				const dupe = copperScreens.findIndex((cs) => JSON.stringify(cs.screen) === JSON.stringify(copperScreen));
				if(dupe === -1)
					copperScreens.push({ screen: copperScreen, frames: [i + 1] });
				else
					copperScreens[dupe].frames.push(i + 1);
			}
		};
		addCopperScreen(frame);
		MODELS.forEach((_, i) => i !== frame && addCopperScreen(i));

		bitmaps.unshift(...getSprites(MODELS[frame].amiga.dmaRecords, MODELS[frame].amiga.customRegs)
			.map((sprite) => ({ ...sprite, frame })));

		for(const cs of copperScreens.reverse()) {
			const copperResource: GfxResource = {
				address: cs.screen.planes[0],
				size: 0,
				name: `${COPPER_SCREEN} (fr. ${cs.frames.sort((a, b) => a - b).join(', ')})*`,
				type: GfxResourceType.bitmap,
				flags: cs.screen.ham ? GfxResourceFlags.bitmap_ham : 0,
				bitmap: {
					width: cs.screen.width,
					height: cs.screen.height,
					numPlanes: cs.screen.planes.length
				}
			};
			bitmaps.unshift({ resource: copperResource, frame, screen: cs.screen });
		}

		return bitmaps;
	}, [frame]);

	const palettes = useMemo(() => {
		const palettes: GfxResourceWithPayload[] = [];

		const { customRegs: startRegs, dmaRecords } = MODELS[frame].amiga;
		const copperPalette = GetPaletteFromCopper(copper, GetCustomRegsAfterDma(startRegs, dmaRecords, dmaRecords.length));
		const copperResource: GfxResource = {
			address: 0, // TODO
			size: 32 * 2,
			name: '*Copper*',
			type: GfxResourceType.palette,
			flags: 0,
			palette: {
				numEntries: copperPalette.length >>> 1
			}
		};
		palettes.push({ resource: copperResource, frame, palette: copperPalette });

		const customRegs = GetCustomRegsAfterDma(MODELS[frame].amiga.customRegs, MODELS[frame].amiga.dmaRecords, CpuCyclesToDmaCycles(shownTime));
		const customRegsPalette = GetPaletteFromCustomRegs(new Uint16Array(customRegs));
		const customRegsResource: GfxResource = {
			address: Custom.ByName("COLOR00").adr,
			size: 32 * 2,
			name: '*Custom Registers*',
			type: GfxResourceType.palette,
			flags: 0,
			palette: {
				numEntries: 32
			}
		};
		palettes.push({ resource: customRegsResource, frame, palette: customRegsPalette });

		MODELS[frame].amiga.gfxResources.filter((r) => r.type === GfxResourceType.palette).sort((a, b) => a.name.localeCompare(b.name)).forEach((resource) => {
			const palette = GetPaletteFromMemory(MODELS[frame].memory, resource.address, resource.palette.numEntries);
			palettes.push({ resource, frame, palette });
		});

		return palettes;
	}, [frame, shownTime]);

	const [state, setState] = [useStore(), useStore.setState];
	// the same bitmap in the current frame: the address of a sprite or of a buffer can change
	if(state.bitmap?.frame !== frame && state.bitmap?.resource.name.startsWith(COPPER_SCREEN))
		state.bitmap = undefined;
	state.bitmap = bitmaps.find(({ resource }) => resource.name === state.bitmap?.resource.name) ?? bitmaps[0];
	if (state.palette === undefined)
		state.palette = palettes[0];
	if (state.overlay === undefined)
		state.overlay = "";

	// update custom registers palette on time change
	if(state.palette.resource.address === Custom.ByName("COLOR00").adr)
		state.palette.palette = palettes.find((p) => p.resource.address === Custom.ByName("COLOR00").adr).palette;
	const onChangeBitmap = (selected: GfxResourceWithPayload) => { setState({ bitmap: selected }); };
	const onChangePalette = (selected: GfxResourceWithPayload) => { setState({ palette: selected }); };

	const onChangeOverlay = ({currentTarget}: JSX.TargetedEvent<HTMLSelectElement, Event>) => { setState({ overlay: currentTarget.value }); };

	const { overlayEmpty, written } = useMemo(() => {
		if(!state.overlay || !state.bitmap)
			return { overlayEmpty: false, written: undefined };
		const end = CpuCyclesToDmaCycles(shownTime);
		const { dmaRecords } = MODELS[frame].amiga;
		// the blit rectangles need writes of the blitter
		const records = state.overlay === 'blitrects' ? dmaRecords.slice(0, end).filter(({ reg }) => reg === 0) : dmaRecords;
		if(countWrites(state.bitmap.screen, records, end))
			return { overlayEmpty: false, written: undefined };
		// the bitmap that is drawn: with a double buffer, not the one that is displayed
		let [written, max]: [GfxResourceWithPayload, number] = [undefined, 0];
		for(const bitmap of bitmaps) {
			const count = countWrites(bitmap.screen, records, end);
			if(count > max)
				[written, max] = [bitmap, count];
		}
		return { overlayEmpty: true, written };
	}, [state.overlay, state.bitmap, bitmaps, frame, shownTime]);

	if(!state.bitmap)
		return <div class={styles.notice}>This frame has no bitplane and no sprite: its picture is only made with the background color, COLOR00.</div>;

	return <>
		<div style={{ fontSize: 'var(--vscode-editor-font-size)', marginBottom: '5px' }}>
			Bitmap:&nbsp;
			<GfxResourceDropdown options={bitmaps} value={state.bitmap} onChange={onChangeBitmap} />
			&nbsp;
			Palette:&nbsp;
			<GfxResourceDropdown options={palettes} value={state.palette} onChange={onChangePalette} />
			&nbsp;
			Overlay:&nbsp;
			<select className="select" alt="Overlay" aria-label="Overlay" value={state.overlay} onInput={onChangeOverlay}>
				<option value="">None</option>
				<option value="blitrects">Blit Rects</option>
				<option value="overdraw">Overdraw</option>
			</select>
		</div>
		{state.overlay && <div class={styles.notice}>
			{overlayEmpty ? <>
				{state.overlay === 'blitrects' ? 'The blitter does not write' : 'Nothing is written'} to this bitmap {time === 0 ? 'during this frame' : 'before the time cursor'}.
				{written && <>{' '}<button class={styles.notice_button} onClick={() => onChangeBitmap(written)}>Show {written.resource.name.replace(/\*/g, '')}, drawn by this frame</button></>}
			</> : <>
				{state.overlay === 'blitrects' ? 'What each blit wrote' : 'Writes to each byte, all the bitplanes together'}{time === 0 ? ', in the whole frame' : ', before the time cursor'}.{' '}
				{state.overlay === 'overdraw' && overdrawColors.map((color, index) => <span class={styles.memory_key}>
					<i style={{ background: GetColorCss(color) }} />{index + 1}{index === overdrawColors.length - 1 ? ' or more' : ''}
				</span>)}
			</>}
		</div>}
		<div style={{ overflow: 'auto' }}>
			<Screen frame={frame} time={shownTime} scale={state.bitmap.screen.type === ScreenType.sprite ? 8 : 2} screen={state.bitmap.screen} mask={state.bitmap.mask} palette={state.palette.palette} flags={state.bitmap.resource.flags} overlay={state.overlay} />
		</div>
	</>;
};
