import { ComponentChildren, FunctionComponent, JSX } from 'preact';
import { StateUpdater, useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ColorSwap, CpuCyclesToDmaCycles, DmaCyclesToCpuCycles, dmaTypes, DmaTypes, GetColorCss, NR_DMA_REC_HPOS, NR_DMA_REC_VPOS } from '../dma';
import { IProfileModel } from '../model';
import { DefaultDeniseState, getScreen } from '../screen';
import { useWindowSize } from '../useWindowSize';
import { Activity, activityAt, describePixel, describeSlot, FIRST, FRAME, getActivities, getMap, Lane, laneOf, LINE, lineOf, Meeting, mostInterestingTime, pixelIndex, slotOf, timeOf } from './activity';
import { BitplanesView, getBitplanes } from './bitplanes';
import { BlitsView } from './blits';
import { SpritesView } from './sprites';
import styles from './inside.module.css';

declare const MODELS: IProfileModel[];

const colorOf = (type: number) => GetColorCss(ColorSwap(dmaTypes.get(type).subtypes.get(0).color));

interface LaneInfo { title: string; color: string; hint: string }
/** In the order of the rows: see Lane */
const LANES: LaneInfo[] = [
	{ title: 'Beam', color: 'var(--vscode-foreground)', hint: 'The picture of this line, drawn from left to right while everything below happens' },
	{ title: 'Bitplanes', color: colorOf(DmaTypes.BITPLANE), hint: 'DMA that reads the picture in the memory, always on time for the beam' },
	{ title: 'Sprites', color: colorOf(DmaTypes.SPRITE), hint: 'DMA that reads the 8 sprites, before the picture of the line starts' },
	{ title: 'Audio', color: colorOf(DmaTypes.AUDIO), hint: 'DMA that reads the samples of the 4 sound channels' },
	{ title: 'Refresh, disk', color: colorOf(DmaTypes.REFRESH), hint: 'Upkeep of the memory, and the disk drive' },
	{ title: 'Copper', color: colorOf(DmaTypes.COPPER), hint: 'Small processor that follows the beam, and writes to the registers of the chips at the right position' },
	{ title: 'Blitter', color: colorOf(DmaTypes.BLITTER), hint: 'Copies and combines blocks of memory, without the CPU' },
	{ title: 'CPU', color: colorOf(DmaTypes.CPU), hint: 'The 68000, that runs your program' },
	{ title: 'Chip bus', color: 'var(--vscode-foreground)', hint: 'The way to the memory, shared by all: one device at a time. Each column is a slot of 280 ns' },
];
const ORDER = [Lane.bitplanes, Lane.sprites, Lane.audio, Lane.refresh, Lane.copper, Lane.blitter, Lane.cpu];

const ROW = 24; // height of a lane
const BOX = 14; // height of a slot in a lane
const LABELS = 92; // width of the names
const TOP = 18; // numbers of the meetings
const busY = TOP + Lane.bus * ROW + 8;
const HEIGHT = busY + 30 + 16;
const laneY = (lane: Lane) => lane === Lane.bus ? busY : TOP + lane * ROW;

const SPEEDS = [{ title: 'slow', slots: 4 }, { title: 'normal', slots: 20 }, { title: 'fast', slots: LINE }];
const TICK = 50; // ms

const SCREEN_WIDTH = NR_DMA_REC_HPOS * 4; // 4 pixels per slot
const SCREEN_HEIGHT = NR_DMA_REC_VPOS * 2;

const MAP_LANES = [Lane.bitplanes, Lane.sprites, Lane.audio, Lane.copper, Lane.blitter, Lane.cpu];
const MAP_COLUMN = 14;
const MAP_WIDTH = MAP_LANES.length * MAP_COLUMN;

const MANUAL = 'http://amigadev.elowar.com/read/ADCD_2.1/Hardware_Manual_guide/';

/** Width of the text that fits in a band, roughly */
const fit = (text: string, width: number) => text.length * 6 < width ? text : '';

/** Drawing of a line: what each device does, and who has the bus */
const LineDrawing: FunctionComponent<{
	model: IProfileModel;
	line: number;
	slotWidth: number;
	activities: ReturnType<typeof getActivities>;
	meetings: Meeting[];
}> = ({ model, line, slotWidth: w, activities, meetings }) => useMemo(() => {
	const first = timeOf(line, 0);
	const bands = (list: Activity[], lane: Lane) => list.filter((a) => a.start < first + LINE && a.end > first).map((a) => {
		const x = Math.max(0, a.start - first) * w;
		const width = Math.min(LINE, a.end - first) * w - x;
		const y = laneY(lane) + 1;
		return <>
			<rect x={x} y={y} width={width} height={ROW - 3} fill={a.wait ? 'url(#wait)' : LANES[lane].color} opacity={a.wait ? 1 : 0.25}><title>{`${LANES[lane].title} ${a.text}`}</title></rect>
			{!a.wait && <rect x={x} y={y} width={Math.min(width, 1)} height={ROW - 3} fill={LANES[lane].color} />}
		</>;
	});
	// over the slots, to be read
	const labels = (list: Activity[], lane: Lane) => list.filter((a) => a.start < first + LINE && a.end > first).map((a) => {
		const x = Math.max(0, a.start - first) * w;
		const label = fit(a.label, Math.min(LINE, a.end - first) * w - x);
		return label && <g class={styles.label}>
			<rect x={x + 3} y={laneY(lane) + 4} width={label.length * 5.6 + 6} height={ROW - 9} rx={2} />
			<text x={x + 6} y={laneY(lane) + ROW / 2 + 3.5}>{label}</text>
		</g>;
	});

	const slots: JSX.Element[] = [];
	for(let slot = 0; slot < LINE; slot++) {
		const record = model.amiga.dmaRecords[first + slot];
		if(!record)
			break; // end of the last line
		const lane = laneOf(record);
		const x = slot * w;
		if(record.missing)
			slots.push(<rect x={x} y={busY} width={w + 0.2} height={30} fill="url(#wait)"><title>Not recorded by the emulator</title></rect>);
		if(activities.refused.has(first + slot))
			slots.push(<rect x={x} y={laneY(Lane.cpu) + ROW - 6} width={w} height={4} class={styles.refused} />);
		if(lane === undefined)
			continue;
		slots.push(<rect x={x} y={laneY(lane) + (ROW - BOX) / 2} width={w - 0.6} height={BOX} fill={LANES[lane].color} />);
		slots.push(<rect x={x} y={busY} width={w - 0.6} height={30} fill={LANES[lane].color} />);
	}

	return <>
		<defs><pattern id="wait" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
			<line x1="0" y1="0" x2="0" y2="6" class={styles.hatch} />
		</pattern></defs>
		{LANES.map((_, lane) => <rect x={0} y={laneY(lane)} width={LINE * w} height={lane === Lane.bus ? 30 : ROW - 1} class={styles.row} />)}
		{bands(activities.copper, Lane.copper)}
		{bands(activities.blitter, Lane.blitter)}
		{bands(activities.cpu, Lane.cpu)}
		{slots}
		{labels(activities.copper, Lane.copper)}
		{labels(activities.blitter, Lane.blitter)}
		{labels(activities.cpu, Lane.cpu)}
		{meetings.map((m, i) => {
			const x = (m.time - first + 0.5) * w;
			const y1 = laneY(m.from) + ROW / 2, y2 = laneY(m.to) + (m.to > m.from ? 2 : ROW - 3);
			const d = m.to > m.from ? -5 : 5;
			return <g class={styles.meeting}>
				{m.to !== Lane.bus && m.from !== Lane.bus && <><line x1={x} x2={x} y1={y1} y2={y2} /><path d={`M${x} ${y2} l-4 ${d} h8 z`} /></>}
				<line x1={x} x2={x} y1={TOP - 2} y2={y1} class={styles.thin} />
				<circle cx={x} cy={8} r={7.5} /><text x={x} y={11.5}>{i + 1}</text>
				<title>{m.text}</title>
			</g>;
		})}
		{[0, 50, 100, 150, 200].map((slot) => <text class={styles.axis} x={(slot + 0.5) * w} y={HEIGHT - 3}>{slot}</text>)}
	</>;
}, [model, line, w, activities, meetings]);

/** All the lines of the picture, beside it: which devices use the bus, and where */
const BusMap: FunctionComponent<{ model: IProfileModel; activities: ReturnType<typeof getActivities>; line: number }> = ({ model, activities, line }) => {
	const canvas = useRef<HTMLCanvasElement>();
	const map = useMemo(() => getMap(model, activities), [model, activities]);
	useEffect(() => {
		const context = canvas.current.getContext('2d');
		context.clearRect(0, 0, MAP_WIDTH, NR_DMA_REC_VPOS);
		MAP_LANES.forEach((lane, column) => {
			context.fillStyle = LANES[lane].color;
			map.forEach((lanes, y) => {
				if(lanes[lane]) {
					// one slot can be seen
					context.globalAlpha = Math.min(1, 0.45 + lanes[lane] * 1.5);
					context.fillRect(column * MAP_COLUMN + 1, y, MAP_COLUMN - 2, 1);
				}
			});
		});
		context.globalAlpha = 1;
	}, [map]);
	return <div class={styles.map}>
		<canvas ref={canvas} width={MAP_WIDTH} height={NR_DMA_REC_VPOS} aria-label="Devices that use the bus in each line" />
		<i style={{ top: `${(line + 0.5) / NR_DMA_REC_VPOS * 100}%` }} />
		{MAP_LANES.map((lane, column) => <span title={LANES[lane].title + (lane === Lane.cpu ? ', without its waits' : '')}
			style={{ left: `${column / MAP_LANES.length * 100}%`, width: `${100 / MAP_LANES.length}%` }} />)}
	</div>;
};

/** The pixels of the line, over the slots when the beam draws them */
const LinePicture: FunctionComponent<{ pixels: Uint32Array; line: number; width: number }> = ({ pixels, line, width }) => {
	const canvas = useRef<HTMLCanvasElement>();
	useEffect(() => {
		const context = canvas.current.getContext('2d');
		const image = context.createImageData(SCREEN_WIDTH, 1);
		// the first pixels of the slot 0 are at the end of the previous line. The lines are twice in the picture
		const row = new Uint32Array(image.data.buffer);
		const start = 2;
		if(line > 0)
			row.set(pixels.subarray((line * 2 - 1) * SCREEN_WIDTH - start, (line * 2 - 1) * SCREEN_WIDTH));
		row.set(pixels.subarray(line * 2 * SCREEN_WIDTH, (line * 2 + 1) * SCREEN_WIDTH - start), start);
		context.putImageData(image, 0, 0);
	}, [pixels, line]);
	return <canvas ref={canvas} width={SCREEN_WIDTH} height={1} class={styles.linePicture} style={{ left: LABELS, top: laneY(Lane.beam), width, height: ROW - 1 }} />;
};

const Device: FunctionComponent<{ lane: Lane; hasBus: boolean; wait?: boolean; children?: ComponentChildren }> = ({ lane, hasBus, wait, children }) =>
	<li class={wait ? styles.waiting : undefined}>
		<span class={styles.chip} style={{ background: LANES[lane].color }} />
		<b title={LANES[lane].hint}>{LANES[lane].title}</b> <span>{children}</span>
		{hasBus && <em>has the bus</em>}
	</li>;

/** Where the user was before a jump, that can be to another frame. time: in CPU cycles */
export interface Moment { frame: number; time: number }

export const InsideView: FunctionComponent<{
	frame: number;
	time: number; // in CPU cycles, as in the other views
	setTime: StateUpdater<number>;
	setFrame: StateUpdater<number>;
	origin?: Moment;
	setOrigin: StateUpdater<Moment | undefined>;
}> = ({ frame, time, setTime, setFrame, origin, setOrigin }) => {
	const model = MODELS[frame];
	const symbols = MODELS[0].base.symbols;
	const activities = useMemo(() => getActivities(model), [model]);
	const bitplanes = useMemo(() => getBitplanes(model), [model]);
	// picture of the frame
	const [sources, , indexes, pixels] = useMemo(() => getScreen(2, model, model, 0, DefaultDeniseState), [model]);
	const start = useMemo(() => mostInterestingTime(model, activities, indexes), [model, activities, indexes]);
	const now = time === 0 ? start : Math.max(FIRST, Math.min(CpuCyclesToDmaCycles(time), FRAME - 1));
	const line = lineOf(now), slot = slotOf(now);

	const nowRef = useRef(now);
	nowRef.current = now;
	const goTo = useCallback((next: number) => setTime(DmaCyclesToCpuCycles(Math.max(FIRST, Math.min(next, FRAME - 1)))), [setTime]);

	const goToAndStop = useCallback((next: number) => { setPlaying(false); goTo(next); }, [goTo]);

	// the view is created again for another frame
	const goToFrame = useCallback((target: number, next: number) => {
		setOrigin({ frame, time: DmaCyclesToCpuCycles(nowRef.current) });
		setFrame(target);
		goToAndStop(next);
	}, [frame, setOrigin, setFrame, goToAndStop]);
	const goBack = useCallback(() => {
		setPlaying(false);
		setFrame(origin.frame);
		setTime(origin.time);
		setOrigin(undefined);
	}, [origin, setFrame, setTime, setOrigin]);

	const [speed, setSpeed] = useState(1);
	const [playing, setPlaying] = useState(false);
	useEffect(() => {
		if(!playing)
			return;
		let rest = 0;
		const timer = setInterval(() => {
			rest += SPEEDS[speed].slots * TICK / 1000;
			const step = Math.floor(rest);
			rest -= step;
			if(step)
				goTo((nowRef.current + step) % FRAME);
		}, TICK);
		return () => clearInterval(timer);
	}, [playing, speed, goTo]);

	const screen = useMemo(() => {
		const canvas = document.createElement('canvas');
		canvas.width = SCREEN_WIDTH;
		canvas.height = SCREEN_HEIGHT;
		const context = canvas.getContext('2d');
		const image = context.createImageData(canvas.width, canvas.height);
		new Uint32Array(image.data.buffer).set(pixels);
		context.putImageData(image, 0, 0);
		return canvas;
	}, [pixels]);
	// place of the beam in the picture
	const beam = pixelIndex(now);
	const beamX = beam % SCREEN_WIDTH, beamY = Math.floor(beam / SCREEN_WIDTH) * 2;
	const screenCanvas = useRef<HTMLCanvasElement>();
	useEffect(() => {
		const context = screenCanvas.current.getContext('2d');
		const { width, height } = screen;
		context.clearRect(0, 0, width, height); // the border is transparent
		context.drawImage(screen, 0, 0);
		// what the beam has not drawn yet
		context.fillStyle = 'rgba(0, 0, 0, 0.45)';
		context.fillRect(beamX + 2, beamY, width, 2);
		context.fillRect(0, beamY + 2, width, height);
		context.fillStyle = 'rgba(255, 255, 255, 0.9)';
		context.fillRect(0, beamY - 1, width, 1);
		context.fillRect(0, beamY + 2, width, 1);
		context.beginPath();
		context.arc(beamX, beamY + 1, 7, 0, 2 * Math.PI);
		context.fillStyle = '#ffffff';
		context.fill();
		context.lineWidth = 2;
		context.strokeStyle = '#000000';
		context.stroke();
	}, [screen, beamX, beamY]);
	const onScreen = useCallback((evt: JSX.TargetedPointerEvent<HTMLElement>, keepSlot = false) => {
		if(!(evt.buttons & 1))
			return;
		const { left, top, width, height } = evt.currentTarget.getBoundingClientRect();
		const ratio = (value: number, size: number) => Math.max(0, Math.min(0.9999, value / size));
		setPlaying(false);
		const row = Math.floor(ratio(evt.clientY - top, height) * NR_DMA_REC_VPOS);
		goTo(timeOf(row, keepSlot ? slotOf(nowRef.current) : Math.min(LINE - 1, Math.round(ratio(evt.clientX - left, width) * LINE))));
	}, [goTo]);
	const onMap = useCallback((evt: JSX.TargetedPointerEvent<HTMLElement>) => onScreen(evt, true), [onScreen]);

	const { width: windowWidth } = useWindowSize();
	const slotWidth = Math.max(4, (windowWidth - 50 - LABELS) / LINE);
	const onLine = useCallback((evt: JSX.TargetedPointerEvent<SVGSVGElement>) => {
		if(!(evt.buttons & 1))
			return;
		const x = evt.clientX - evt.currentTarget.getBoundingClientRect().left;
		setPlaying(false);
		goTo(timeOf(line, Math.max(0, Math.min(LINE - 1, Math.floor(x / slotWidth)))));
	}, [goTo, line, slotWidth]);

	const onKeyDown = useCallback((evt: KeyboardEvent) => {
		const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -LINE, ArrowDown: LINE }[evt.key];
		if(step && !(evt.target instanceof HTMLSelectElement)) {
			evt.preventDefault();
			setPlaying(false);
			goTo(nowRef.current + step);
		}
	}, [goTo]);

	const meetings = useMemo(() => activities.meetings.filter((m) => lineOf(m.time) === line), [activities, line]);
	const users = useMemo(() => {
		const counts = new Map<Lane | 'missing' | undefined, number>();
		for(const record of model.amiga.dmaRecords.slice(timeOf(line, 0), timeOf(line + 1, 0))) {
			const user = record.missing ? 'missing' : laneOf(record);
			counts.set(user, (counts.get(user) ?? 0) + 1);
		}
		return counts;
	}, [model, line]);
	const missing = users.get('missing');
	const refusals = useMemo(() => {
		let count = 0;
		for(let i = timeOf(line, 0); i < timeOf(line + 1, 0); i++)
			count += activities.refused.has(i) ? 1 : 0;
		return count;
	}, [activities, line]);

	const rgb = pixels[beamY * SCREEN_WIDTH + beamX]; // 0xAABBGGRR
	const beamColor = rgb ? `rgb(${rgb & 0xff}, ${(rgb >> 8) & 0xff}, ${(rgb >> 16) & 0xff})` : 'transparent';
	const bus = describeSlot(model, symbols, activities, now);
	const owner = laneOf(model.amiga.dmaRecords[now]);
	const copper = activityAt(activities.copper, now);
	const blit = activityAt(activities.blitter, now);
	const cpu = activityAt(activities.cpu, now);
	const refused = activities.refused.has(now);

	/** The next one, or the first one of the frame after the last one, as goToDevice */
	const next = (kind?: Meeting['kind']) => {
		const all = activities.meetings.filter((m) => !kind || m.kind === kind);
		return all.find((m) => m.time > now) ?? all[0];
	};
	const nextMeeting = next();
	const jump = (kind: Meeting['kind'], title: string) => {
		const target = next(kind);
		return <button type="button" disabled={!target} title={target ? `Line ${lineOf(target.time)}, slot ${slotOf(target.time)}` : 'None in this picture'} onClick={() => { setPlaying(false); goTo(target.time); }}>{title}</button>;
	};
	/** Next slot of a device, then the first one of the frame. For the CPU, those of a loop that waits are skipped */
	const goToDevice = (lane: Lane) => {
		const { dmaRecords } = model.amiga;
		const isTarget = (time: number) => laneOf(dmaRecords[time]) === lane && !(lane === Lane.cpu && activityAt(activities.cpu, time)?.wait);
		for(let i = 1; i < FRAME; i++) {
			const time = (now + i) % FRAME;
			if(isTarget(time)) {
				setPlaying(false);
				goTo(time);
				return;
			}
		}
	};
	const step = (delta: number, title: string, text: string) =>
		<button type="button" title={title} aria-label={title} onClick={() => { setPlaying(false); goTo(now + delta); }}>{text}</button>;

	return <div class={styles.inside} onKeyDown={onKeyDown}>
		<div class={styles.top}>
			<figure>
				<div class={styles.picture}>
					<canvas ref={screenCanvas} width={screen.width} height={screen.height} onPointerDown={(evt) => onScreen(evt)} onPointerMove={(evt) => onScreen(evt)} aria-label="Picture of the frame, with the position of the beam" />
					<div onPointerDown={onMap} onPointerMove={onMap}><BusMap model={model} activities={activities} line={line} /></div>
				</div>
				<figcaption>The beam draws the picture 50 times a second, line by line. On the right: who uses the bus in each line (the CPU, when it does not wait). Click to move the beam.</figcaption>
			</figure>
			<div class={styles.now}>
				<h2>Line {line}, slot {slot}{MODELS.length > 1 && <small> of frame {frame + 1}</small>}</h2>
				<p class={styles.owner} style={{ borderColor: owner === undefined ? 'var(--vscode-descriptionForeground)' : LANES[owner].color }}>
					<small>On the bus now</small>
					<span><b>{bus.who}</b>{['Nobody', 'Not recorded', 'Memory refresh'].includes(bus.who) ? ': ' : ' '}{bus.text}</span>
				</p>
				<h3>At the same time</h3>
				<ul>
					<li>
						<span class={styles.pixel} style={{ background: beamColor }} />
						<b title={LANES[Lane.beam].hint}>Beam</b> <span>{describePixel(model, now, indexes, sources)}</span>
					</li>
					<Device lane={Lane.cpu} hasBus={owner === Lane.cpu} wait={refused || cpu?.wait}>{refused ? 'asks for the bus, but the blitter has it: it must wait' : cpu?.text ?? 'is not recorded here'}</Device>
					<Device lane={Lane.blitter} hasBus={owner === Lane.blitter}>{blit ? blit.text : 'is free'}</Device>
					<Device lane={Lane.copper} hasBus={owner === Lane.copper} wait={copper?.wait}>{copper ? copper.text : 'goes through its list'}</Device>
				</ul>
				<h3>The bus on this line</h3>
				<div class={styles.share}>
					{ORDER.map((lane) => users.get(lane) && <span title={`${LANES[lane].title}: ${users.get(lane)} slots of ${LINE}`} style={{ flexGrow: users.get(lane), background: LANES[lane].color }} />)}
					<span class={styles.free} title={`Free: ${users.get(undefined) ?? 0} slots of ${LINE}`} style={{ flexGrow: users.get(undefined) ?? 0 }} />
					{missing && <span class={styles.missing} title={`Not recorded: ${missing} slots of ${LINE}`} style={{ flexGrow: missing }} />}
				</div>
				<p class={styles.counts}>
					{ORDER.map((lane) => users.get(lane) && <span><span class={styles.chip} style={{ background: LANES[lane].color }} />{LANES[lane].title} {users.get(lane)}</span>)}
					<span><span class={styles.chip} />Free {users.get(undefined) ?? 0}</span>
					{missing && <span title="FS-UAE does not record all the slots"><span class={`${styles.chip} ${styles.missing}`} />Not recorded {missing}</span>}
				</p>
				{refusals > 0 && <p>The CPU was refused {refusals} slots by the blitter. After 3 refusals in a row, the blitter leaves it one, unless the program sets BLTPRI.</p>}
			</div>
		</div>
		<div class={styles.controls}>
			{step(-LINE, 'Previous line', '▲ Line')}{step(LINE, 'Next line', '▼ Line')}
			{step(-1, 'Previous slot', '◀')}
			<button type="button" class={styles.play} onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play'}</button>
			{step(1, 'Next slot', '▶')}
			<select aria-label="Speed" value={speed} onInput={({ currentTarget }) => setSpeed(parseInt(currentTarget.value))}>
				{SPEEDS.map(({ title }, i) => <option value={i}>{title}</option>)}
			</select>
			<span>Go to the next</span>
			{jump('interrupt', 'Interrupt')}{jump('copper', 'Copper wake-up')}{jump('blitStart', 'Blit start')}{jump('blitEnd', 'Blit end')}{jump('color', 'Color by the CPU')}
			{origin && <button type="button" class={styles.back} onClick={goBack}>↩ Back to the pixel{origin.frame !== frame && ` of frame ${origin.frame + 1}`}</button>}
		</div>
		<div class={styles.drawing} style={{ width: LABELS + LINE * slotWidth, height: HEIGHT }}>
			{LANES.map(({ title, hint, color }, lane) => {
				const device = lane !== Lane.beam && lane !== Lane.bus;
				const unused = device && !activities.used.has(lane);
				return <button type="button" disabled={!device || unused} onClick={() => goToDevice(lane)}
					class={`${styles.name} ${lane === owner || lane === Lane.bus ? styles.active : ''} ${unused ? styles.unused : ''}`}
					title={hint + (unused ? '. Not used in this picture' : device ? '. Click: next time it uses the bus' : '')}
					style={{ top: laneY(lane), height: lane === Lane.bus ? 30 : ROW - 1, width: LABELS - 8, borderColor: color }}>{title}</button>;
			})}
			<svg width={LINE * slotWidth} height={HEIGHT} style={{ left: LABELS }} tabIndex={0} role="img" aria-label="What each device does on this line" onPointerDown={onLine} onPointerMove={onLine}>
				<LineDrawing model={model} line={line} slotWidth={slotWidth} activities={activities} meetings={meetings} />
				<g class={styles.cursor}>
					{owner !== undefined && <line x1={(slot + 0.5) * slotWidth} x2={(slot + 0.5) * slotWidth} y1={laneY(owner) + ROW / 2} y2={busY} style={{ stroke: LANES[owner].color, strokeWidth: 3 }} />}
					<rect x={slot * slotWidth - 1} y={TOP - 1} width={slotWidth + 1.4} height={busY + 32 - TOP} />
				</g>
			</svg>
			<LinePicture pixels={pixels} line={line} width={LINE * slotWidth} />
		</div>
		<p class={styles.legend}>
			<span><i class={styles.solid} />uses the bus</span>
			<span><i class={styles.band} />works without the bus</span>
			<span><i class={styles.hatched} />waits</span>
			<span><i class={styles.refusedKey} />the blitter keeps the bus, the CPU must wait</span>
			<span><i class={styles.number}>1</i>one device acts on another</span>
		</p>
		{meetings.length > 0 && <ol class={styles.meetings}>
			{meetings.map((m, i) => <li><button type="button" class={m.time === now ? styles.current : undefined} onClick={() => goTo(m.time)}>
				<i class={styles.number}>{i + 1}</i><small>slot {slotOf(m.time)}</small> {m.text}
			</button></li>)}
		</ol>}
		{meetings.length === 0 && nextMeeting && <p class={styles.meetings}>
			No event on this line. {nextMeeting.time > now ? 'The next one' : 'The first one of the picture'}:
			<button type="button" onClick={() => goToAndStop(nextMeeting.time)}><small>line {lineOf(nextMeeting.time)}</small> {nextMeeting.text}</button>
		</p>}
		<BitplanesView frame={frame} bitplanes={bitplanes} now={now} symbols={symbols} sources={sources} goTo={goToAndStop} goToFrame={goToFrame} />
		<SpritesView model={model} now={now} sources={sources} symbols={symbols} goTo={goToAndStop} />
		<BlitsView model={model} now={now} activities={activities} bitplanes={bitplanes} symbols={symbols} goTo={goToAndStop} />
		<p class={styles.more}>
			Only one device can use the memory at a time, but they all work in parallel. From the first to the last served: disk, audio, sprites and bitplanes,
			that cannot be late; then the Copper, the blitter, and the CPU. More in the Amiga Hardware Reference
			Manual: <a href={MANUAL + 'node012B.html'}>sharing the bus</a>, <a href={MANUAL + 'node0048.html'}>the Copper</a>, <a href={MANUAL + 'node0123.html'}>waiting for the blitter</a>.
		</p>
	</div>;
};
