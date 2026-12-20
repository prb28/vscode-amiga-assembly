import { FunctionComponent } from 'preact';
import { useMemo } from 'preact/hooks';
import { DisplayUnit, formatValue, shortPath } from './display';
import { DmaCyclesToCpuCycles, DmaTypes, dmaTypes } from './dma';
import { getStoppedWork } from './inside/activity';
import { IProfileModel } from './model';
import { WAIT_NAMES } from '../../profileSummary';
import { routineColor, STOPPED_COLOR, waitColors, WORK_COLOR } from './palette';
import styles from './summary.module.css';
import { IOpenDocumentMessage } from './types';
import { VsCodeApi } from './vscodeApi';

declare const MODELS: IProfileModel[];

/** Users of the bus, in the order of the bar */
const BUS_USERS = [
	DmaTypes.CPU, DmaTypes.BLITTER, DmaTypes.COPPER, DmaTypes.BITPLANE,
	DmaTypes.SPRITE, DmaTypes.AUDIO, DmaTypes.DISK, DmaTypes.REFRESH,
];

const percents = (ratio: number) => `${(100 * ratio).toFixed(ratio > 0 && ratio < 0.1 ? 1 : 0)}%`;

const cssColor = (abgr: number) =>
	`rgb(${abgr & 0xff}, ${(abgr >>> 8) & 0xff}, ${(abgr >>> 16) & 0xff})`;

const openSource = (file: string, line: number, toSide: boolean) =>
	VsCodeApi.postMessage<IOpenDocumentMessage>({
		type: 'openDocument',
		location: { lineNumber: line, columnNumber: 0, source: { path: file } },
		toSide,
	});

const Tile: FunctionComponent<{
	label: string;
	value: string;
	name: string;
	color?: string;
	file?: string;
	line?: number;
}> = ({ label, value, name, color, file, line }) => {
	const content = <>
		<span class={styles.label}>{label}</span>
		<span class={styles.value}>{value}</span>
		<span class={styles.name}>{color && <i class={styles.swatch} style={{ background: color }} />}{name}</span>
	</>;
	return file
		? <button class={styles.tile} title={`Open ${file}:${line} (Alt: to the side)`} onClick={(e) => openSource(file, line, e.altKey)}>{content}</button>
		: <div class={styles.tile}>{content}</div>;
};

interface IShare {
	name: string;
	color: string;
	ratio: number;
}

/** A bar split between the users of a resource, with its legend */
const Shares: FunctionComponent<{ label: string; value: string; title?: string; shares: IShare[] }> = ({ label, value, title, shares }) =>
	<div class={styles.shares} title={title}>
		<span class={styles.label}>{label} <b>{value}</b></span>
		<div class={styles.bar}>
			{shares.map(({ name, color, ratio }) => <span title={`${name}: ${percents(ratio)}`} style={{ flexGrow: ratio, background: color }} />)}
		</div>
		<div class={styles.legend}>
			{shares.map(({ name, color, ratio }) => <span><i class={styles.swatch} style={{ background: color }} />{name} <b>{percents(ratio)}</b></span>)}
		</div>
	</div>;

/** What matters in a frame: its most expensive routine and source line, the time left, and who uses the bus */
export const Summary: FunctionComponent<{ frame: number; displayUnit: DisplayUnit; brief?: boolean }> = ({ frame, displayUnit, brief }) => {
	const model = MODELS[frame];

	const routine = useMemo(() => {
		const routines = new Map<string, { name: string; file: string; line: number; self: number }>();
		for(const { callFrame, selfTime } of model.locations) {
			if(callFrame.scriptId === '#dma' || callFrame.lineNumber < 0
				|| callFrame.functionName === WAIT_NAMES.blitter || callFrame.functionName === WAIT_NAMES.idle)
				continue;
			const key = `${callFrame.url}:${callFrame.functionName}`;
			const found = routines.get(key);
			if(found)
				found.self += selfTime;
			else
				routines.set(key, { name: callFrame.functionName, file: callFrame.url, line: callFrame.lineNumber, self: selfTime });
		}
		return [...routines.values()].sort((a, b) => b.self - a.self)[0];
	}, [model]);

	const line = useMemo(() => (model.amiga.lineCosts ?? [])
		.map((cost) => ({ ...cost, work: cost.cycles - (cost.waitCycles ?? 0) }))
		.sort((a, b) => b.work - a.work)[0], [model]);

	const bus = useMemo(() => {
		const counts = new Map<number, number>();
		for(const { type, reg } of model.amiga.dmaRecords) {
			if(reg !== undefined)
				counts.set(type, (counts.get(type) ?? 0) + 1);
		}
		const total = model.amiga.dmaRecords.filter(({ missing }) => !missing).length; // FS-UAE does not record all the cycles
		const users = BUS_USERS.filter((type) => counts.has(type)).map((type) => ({
			name: type === DmaTypes.BITPLANE ? 'Bitplanes' : dmaTypes.get(type).name,
			color: cssColor(dmaTypes.get(type).subtypes.values().next().value.color),
			ratio: counts.get(type) / total,
		}));
		return { users, free: 1 - users.reduce((sum, { ratio }) => sum + ratio, 0) };
	}, [model]);

	const cpu = useMemo(() => {
		const waits = model.amiga.waits;
		if(!waits)
			return undefined;
		const total = model.timeDeltas.reduce((sum, delta) => sum + delta, 0) || 1;
		const blitter = waits.blitter / total;
		const idle = waits.idle / total;
		const stopped = DmaCyclesToCpuCycles(getStoppedWork(model)) / total;
		return { idle, shares: [
			{ name: 'Work', color: WORK_COLOR, ratio: 1 - blitter - idle - stopped },
			{ name: 'Stopped by the blitter', color: STOPPED_COLOR, ratio: stopped },
			{ name: 'Blitter wait', color: waitColors.blitter, ratio: blitter },
			{ name: 'Idle', color: waitColors.idle, ratio: idle },
		].filter(({ ratio }) => ratio > 0) };
	}, [model]);

	if(brief) {
		return <>{[
			routine && `Hottest routine ${routine.name} ${formatValue(routine.self, model.duration, displayUnit)}`,
			cpu && `CPU time left ${percents(cpu.idle)}`,
			`Bus usage ${percents(1 - bus.free)}`,
		].filter(Boolean).join(' · ')}</>;
	}

	const legend = [...bus.users, { name: 'Free', color: 'var(--free-bus)', ratio: bus.free }];
	return <div class={styles.summary}>
		{routine && <Tile label="Hottest routine" value={formatValue(routine.self, model.duration, displayUnit)} name={routine.name}
			color={routineColor(routine.name)} file={routine.file} line={routine.line} />}
		{line && <Tile label="Hottest line" value={formatValue(line.work, model.duration, displayUnit)} name={`${shortPath(line.file)}:${line.line}`}
			file={line.file} line={line.line} />}
		{cpu && <Shares label="CPU time left" value={percents(cpu.idle)} shares={cpu.shares}
			title="Idle: loops that wait for the next frame, an interrupt or an input. Blitter wait: loops that read DMACONR. Stopped by the blitter: with BLTPRI, the CPU cannot use the bus before the end of the blit." />}
		<Shares label="Bus usage" value={percents(1 - bus.free)} shares={legend} />
	</div>;
};
