import { FunctionComponent } from 'preact';
import { isChange, type ProfileComparison } from '../../profileSummary';
import styles from './compare.module.css';
import { DisplayUnit, formatValue, shortPath } from './display';
import { routineColor, waitColors, WORK_COLOR } from './palette';
import { ICompare, IOpenDocumentMessage } from './types';
import { VsCodeApi } from './vscodeApi';

const askProfile = () => VsCodeApi.postMessage<ICompare>({ type: 'compare' });

const openSource = (file: string, line: number, toSide: boolean) =>
	VsCodeApi.postMessage<IOpenDocumentMessage>({
		type: 'openDocument',
		location: { lineNumber: line, columnNumber: 0, source: { path: file } },
		toSide,
	});

type Format = (cycles: number) => string;

/** The sign and the arrow give the direction, not only the color */
const Delta: FunctionComponent<{ before: number; after: number; moreIsBetter?: boolean; format: Format }> = ({ before, after, moreIsBetter = false, format }) => {
	const change = after - before;
	if(!isChange(before, after))
		return <span class={styles.same}>=</span>;
	const more = change > 0;
	return <span class={more === moreIsBetter ? styles.better : styles.worse}>{more ? '▲ +' : '▼ −'}{format(Math.abs(change))}</span>;
};

/** Before, after and difference, in the cells of a table */
const Cells: FunctionComponent<{ before?: number; after?: number; format: Format }> = ({ before, after, format }) => <>
	<td>{before === undefined ? '–' : format(before)}</td>
	<td>{after === undefined ? '–' : format(after)}</td>
	<td><Delta before={before ?? 0} after={after ?? 0} format={format} /></td>
</>;

const Source: FunctionComponent<{ file: string; line: number; removed: boolean }> = ({ file, line, removed }) => {
	if(!file)
		return null;
	if(removed) // its line is the one of the older source
		return <span class={styles.same}>removed</span>;
	return <a href="#" title={`${file}:${line} (Alt: to the side)`} onClick={(e) => { e.preventDefault(); openSource(file, line, e.altKey); }}>{shortPath(file)}:{line}</a>;
};

export const CompareView: FunctionComponent<{ name?: string; comparison?: ProfileComparison; displayUnit: DisplayUnit }> = ({ name, comparison, displayUnit }) => {
	if(!comparison)
		return <div class={styles.empty}>
			<p>Choose a profile made before your changes, to see what they gained in each routine and each line.</p>
			<button class={styles.button} onClick={askProfile}>Compare with an older profile...</button>
		</div>;

	const format: Format = (cycles) => formatValue(cycles, 0, displayUnit);
	const { cpu, frames, routines, lines } = comparison;
	const changed = routines.filter(({ before, after }) =>
		isChange(before?.self, after?.self) || isChange(before?.blitterWait, after?.blitterWait));
	const average = (count: number) => count > 1 ? `average of ${count} frames` : '1 frame';

	return <div class={styles.compare}>
		<div class={styles.title}>
			<span>Before: <b>{name}</b> ({average(frames.before)}). After: <b>this profile</b> ({average(frames.after)}).</span>
			<button class={styles.button} onClick={askProfile}>Change...</button>
		</div>
		<div class={styles.tiles}>
			{([
				['Work', cpu.before.work, cpu.after.work, WORK_COLOR, false],
				['Blitter wait', cpu.before.blitterWait, cpu.after.blitterWait, waitColors.blitter, false],
				['Idle', cpu.before.idle, cpu.after.idle, waitColors.idle, true],
			] as const).map(([label, before, after, color, moreIsBetter]) => <div class={styles.tile}>
				<span class={styles.label}><i class={styles.swatch} style={{ background: color }} />{label}</span>
				<span class={styles.value}>{format(after)}</span>
				<span><span class={styles.label}>was {format(before)}</span> <Delta before={before} after={after} moreIsBetter={moreIsBetter} format={format} /></span>
			</div>)}
		</div>
		{changed.length === 0 && lines.length === 0 && <p class={styles.same}>No difference.</p>}
		{changed.length > 0 && <table class={styles.table}>
			<thead>
				<tr><th rowSpan={2}>Routine</th><th colSpan={3}>Work</th><th colSpan={3}>Blitter wait</th><th rowSpan={2}></th></tr>
				<tr><th>Before</th><th>After</th><th>Change</th><th>Before</th><th>After</th><th>Change</th></tr>
			</thead>
			<tbody>
				{changed.map(({ name, file, line, before, after }) => <tr>
					<td><i class={styles.swatch} style={{ background: routineColor(name) }} />{name}</td>
					<Cells before={before?.self} after={after?.self} format={format} />
					<Cells before={before?.blitterWait} after={after?.blitterWait} format={format} />
					<td><Source file={file} line={line} removed={!after} /></td>
				</tr>)}
			</tbody>
		</table>}
		{lines.length > 0 && <table class={styles.table}>
			<thead>
				<tr><th>Line</th><th>Before</th><th>After</th><th>Change</th><th>Routine</th><th></th></tr>
			</thead>
			<tbody>
				{lines.map(({ text, routine, file, line, before, after }) => <tr>
					<td class={styles.code} title={text}>{text || `line ${line}`}</td>
					<Cells before={before?.cycles} after={after?.cycles} format={format} />
					<td>{routine}</td>
					<td><Source file={file} line={line} removed={!after} /></td>
				</tr>)}
			</tbody>
		</table>}
	</div>;
};
