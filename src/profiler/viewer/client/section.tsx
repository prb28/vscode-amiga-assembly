import { ComponentChildren, FunctionComponent } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import * as ChevronDown from './icons/chevron-down.svg';
import * as ChevronRight from './icons/chevron-right.svg';
import styles from './section.module.css';
import { ISetCollapsed, SectionId } from './types';
import { IVscodeApi, VsCodeApi } from './vscodeApi';

// from the HTML page: the areas collapsed in the last profile that was open
declare const COLLAPSED: SectionId[] | undefined;

interface ISectionState {
	collapsed?: SectionId[];
}

/** Collapsed areas of the page, kept for the next profiles */
export function useCollapsed(): [SectionId[], (id: SectionId) => void] {
	const vscode = VsCodeApi as IVscodeApi<ISectionState>;
	const [collapsed, setCollapsed] = useState<SectionId[]>(() =>
		vscode.getState()?.collapsed ?? (typeof COLLAPSED === 'undefined' ? [] : COLLAPSED));

	const toggle = useCallback((id: SectionId) => {
		const next = collapsed.includes(id) ? collapsed.filter((other) => other !== id) : [...collapsed, id];
		vscode.setState({ ...vscode.getState(), collapsed: next });
		vscode.postMessage<ISetCollapsed>({ type: 'setCollapsed', collapsed: next });
		setCollapsed(next);
	}, [collapsed]);

	// the lists and the graph only measure themselves again when the window is resized
	useEffect(() => { window.dispatchEvent(new Event('resize')); }, [collapsed]);

	return [collapsed, toggle];
}

/** Area of the page, that can be reduced to one line to leave its place to the others */
export const Section: FunctionComponent<{
	id: SectionId;
	title: string;
	brief?: ComponentChildren; // shown next to the title when collapsed
	collapsed: SectionId[];
	toggle: (id: SectionId) => void;
	keep?: boolean; // only hide the content when collapsed, to keep its state
	grow?: boolean; // takes the place that is left
}> = ({ id, title, brief, collapsed, toggle, keep, grow, children }) => {
	const isCollapsed = collapsed.includes(id);
	const label = `${isCollapsed ? 'Expand' : 'Collapse'} ${title}`;
	return <div class={`${styles.section} ${grow && !isCollapsed ? styles.grow : ''}`}>
		<button type="button" class={isCollapsed ? styles.line : styles.chevron} title={label} aria-label={label} aria-expanded={!isCollapsed} onClick={() => toggle(id)}>
			<i dangerouslySetInnerHTML={{ __html: (isCollapsed ? ChevronRight : ChevronDown) as unknown as string }} />
			{isCollapsed && <><b>{title}</b><span>{brief}</span></>}
		</button>
		{(!isCollapsed || keep) && <div class={styles.content} style={isCollapsed ? { display: 'none' } : undefined}>{children}</div>}
	</div>;
};
