import { FunctionComponent } from 'preact';
import { useCallback, useState } from 'preact/hooks';
import { IVscodeApi, VsCodeApi } from '../vscodeApi';
import styles from './inside.module.css';

/** The two ways to look at a profile: how the Amiga makes the picture, or where the time goes */
export type View = 'inside' | 'profiler';

export function useView(): [View, (view: View) => void] {
	const vscode = VsCodeApi as IVscodeApi<{ view?: View }>;
	const [view, setView] = useState<View>(() => vscode.getState()?.view ?? 'profiler');
	const change = useCallback((next: View) => {
		vscode.setState({ ...vscode.getState(), view: next });
		setView(next);
	}, []);
	return [view, change];
}

const VIEWS: { id: View; title: string; hint: string }[] = [
	{ id: 'profiler', title: 'Profiler', hint: 'Where the time of the program goes' },
	{ id: 'inside', title: 'Inside the Amiga', hint: 'How the CPU and the custom chips make the picture together' },
];

export const ViewSwitch: FunctionComponent<{ view: View; setView: (view: View) => void }> = ({ view, setView }) =>
	<div class={styles.switch} role="group" aria-label="View">
		{VIEWS.map(({ id, title, hint }) =>
			<button type="button" title={hint} aria-pressed={view === id} onClick={() => setView(id)}>{title}</button>)}
	</div>;
