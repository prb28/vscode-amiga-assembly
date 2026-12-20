import { FunctionComponent, JSX } from 'preact';
import { useState, useMemo, useCallback, useRef, useEffect } from 'preact/hooks';
import { ToggleButton, Button } from './button';
import * as CaseSensitive from './icons/case-sensitive.svg';
import * as Close from './icons/close.svg';
import * as Sidebar from './icons/layout-sidebar-right-off.svg';
import * as Regex from './icons/regex.svg';
import styles from './layout.module.css';

import { IProfileModel, createCosts } from './model';
import { VsCodeApi } from './vscodeApi';
import { ICpuProfileRaw, IComparisonMessage } from './types';
declare const MODELS: IProfileModel[];
declare let PROFILES: ICpuProfileRaw[];

import { DisplayUnit, DisplayUnitType, formatValue } from './display';
import { UnitSelect } from './unit-select';
import { Summary } from './summary';
import { Section, useCollapsed } from './section';
import { CompareView } from './compare';
import { Filter, IRichFilter } from './filter';

import { Tab, Tabs, TabList, TabPanel } from 'react-tabs';
import './react-tabs.css';
import Split from 'react-split';

import { CopperView } from './debugger/copper';
import { BlitterList } from './debugger/blitter';
import { FlameGraph, Constants as FlameConstants } from './flame/flame-graph';
import { TimeView } from './table/time-view';
import { createTopDownGraph } from './table/topDownGraph';
import { buildColumns } from './flame/stacks';
import { GfxResourcesView } from './debugger/resources';
import { DeniseView } from "./debugger/screen";
import { CustomRegsView } from './debugger/customregs';

import { dmaTypes, DmaTypes, DmaSubTypes } from './dma';
import { Custom } from './custom';
import { ObjdumpView } from './objdump';
import { MemoryView } from './debugger/memory';
import { blitEnd } from './inside/activity';
import { InsideView, Moment } from './inside/inside';
import { useView, ViewSwitch } from './inside/switch';

export const CpuProfileLayout: FunctionComponent<{
	numFramesLoaded: number;
}> = ({ numFramesLoaded = 1 }) => {
	const [frame, setFrame] = useState(0);
	const [regex, setRegex] = useState(false);
	const [caseSensitive, setCaseSensitive] = useState(false);
	const [text, setFilter] = useState('');
	const [displayUnit, setDisplayUnit] = useState<DisplayUnit>(MODELS[0].amiga ? DisplayUnit.PercentFrame : DisplayUnit.Bytes);

	const filter: IRichFilter = useMemo(() => ({ text, caseSensitive, regex }), [text, caseSensitive, regex]);

	const dataFlame = useMemo(() => buildColumns(MODELS[frame]), [frame]);
	const dataTable = useMemo(() => Object.values(createTopDownGraph(MODELS[frame], MODELS[0].base).children), [frame]);

	const flameHeight = useMemo(() => {
		const extraRows = (MODELS[frame].amiga ? 2 : 0) + 1 + 1; // +1 for dmaRecord, +1 for blits, +1 padding, +1 for scrollbar
		let flameHeight = (FlameConstants.BoxHeight) * extraRows + FlameConstants.TimelineHeight;
		for(const col of dataFlame) {
			const y = (FlameConstants.BoxHeight) * (col.rows.length + extraRows) + FlameConstants.TimelineHeight;
			flameHeight = Math.max(flameHeight, y);
		}
		return flameHeight;
	}, [frame]);

	// the source files show the costs of the current frame
	useEffect(() => {
		if(MODELS[frame].amiga)
			VsCodeApi.postMessage(createCosts(MODELS[frame]));
	}, [frame]);

	const [time, setTime] = useState(0); // in CPU-cycles (DMA-cycle = CPU-cycle / 2)
	const [memoryAddr, setMemoryAddrUnsafe] = useState(() => {
		// the screen rather than the address 0, where nothing happens
		const firstPlane = Custom.ByName('BPL1DAT').adr - 0xdff000;
		return MODELS[0].amiga?.dmaRecords.find(({ reg, addr }) => reg === firstPlane && addr !== undefined)?.addr & ~1;
	});
	const setMemoryAddr = useCallback((addr: number) => {
		const memInfo = MODELS[0].memory;
		if((addr >= memInfo.chipMemAddr && addr < memInfo.chipMemAddr + memInfo.chipMem.length)
		|| (addr >= memInfo.bogoMemAddr && addr < memInfo.bogoMemAddr + memInfo.bogoMem.length)) { // only Chipmem & Bogomem
			setMemoryAddrUnsafe(addr & ~1);
		}
	}, [setMemoryAddrUnsafe]);

	enum LeftTab {
		profiler,
		assembly,
		screen,
		resources,
		blitter,
		compare,
		// Only if right tab hidden
		copper,
		customRegs,
		memory,
	}
	enum RightTab {
		copper,
		customRegs,
		memory,
	}

	const defaultLeft = LeftTab.profiler;
	const defaultRight = /*process.env.NODE_ENV === 'development' ? RightTab.memory :*/ RightTab.copper;
	const [leftTab, setLeftTab] = useState(defaultLeft);
	const [rightTab, setRightTab] = useState(defaultRight);
	const [showRight, setShowRight] = useState(true);

	const [collapsed, toggle] = useCollapsed();
	const [view, setView] = useView();
	const [origin, setOrigin] = useState<Moment>();
	const inside = view === 'inside' && !!MODELS[frame].amiga;
	const section = { collapsed, toggle };

	const [comparison, setComparison] = useState<IComparisonMessage>();
	useEffect(() => {
		const listener = ({ data }: MessageEvent<IComparisonMessage>) => {
			if(data?.type === 'comparison') {
				setComparison(data);
				setLeftTab(LeftTab.compare);
				setView('profiler');
			}
		};
		window.addEventListener('message', listener);
		return () => window.removeEventListener('message', listener);
	}, []);

	useEffect(() => {
		// Tabs not visible in left panel if right is enabled:
		const extraTabs = [
			LeftTab.copper,
			LeftTab.customRegs,
			LeftTab.memory,
		];
		if (showRight && extraTabs.includes(leftTab)) {
			// Switch back to default
			setLeftTab(defaultLeft);
		}
	}, [leftTab, showRight]);

	/*useEffect(() => {
		const token = PubSub.subscribe('showBlit', () => setLeftTab(LeftTab.blitter));
		return () => PubSub.unsubscribe(token);
	}, []);*/

	const onClickFrame = useCallback((event: JSX.TargetedMouseEvent<HTMLImageElement>) => {
		const fr = parseInt(event.currentTarget.getAttribute('data'));
		if(MODELS.length >= fr)
			setFrame(fr);
		setOrigin(undefined);
	}, [setFrame]);

	// don't use createPortal, causes too much re-render
	const frameHover = useRef<HTMLImageElement>();

	const onEnterFrame = useCallback((evt: JSX.TargetedMouseEvent<HTMLImageElement>) => {
		const rect = evt.currentTarget.getBoundingClientRect();
		frameHover.current.src = evt.currentTarget.src;
		frameHover.current.parentElement.style.visibility = '';
		frameHover.current.parentElement.style.left = `${Math.min(window.innerWidth - 20 - evt.currentTarget.naturalWidth, rect.left)}px`;
		frameHover.current.parentElement.style.top = `${(rect.bottom + 10)}px`;
	}, [frameHover.current]);
	const onLeaveFrame = useCallback((evt: JSX.TargetedMouseEvent<HTMLImageElement>) => {
		frameHover.current.parentElement.style.visibility = 'hidden';
		frameHover.current.src = '';
	}, [frameHover.current]);

	const colorToHex = (color: number) => '#' +
		((color >>> 0) & 0xff).toString(16).padStart(2, '0') +
		((color >>> 8) & 0xff).toString(16).padStart(2, '0') +
		((color >>> 16) & 0xff).toString(16).padStart(2, '0');

	const cpuColor = colorToHex(dmaTypes.get(DmaTypes.CPU).subtypes.get(DmaSubTypes.CPU_CODE).color);
	const blitColor = colorToHex(dmaTypes.get(DmaTypes.BLITTER).subtypes.get(DmaSubTypes.BLITTER).color);

	const frameBlitCycles = useMemo(() => {
		return PROFILES.map((_, fr) => {
			const blits = MODELS[fr]?.blits ?? [];
			return blits.reduce((sum, { cycleStart }, i) => sum + blitEnd(blits, i) - cycleStart, 0);
		});
	}, [numFramesLoaded]);

	return (
		<>
			{MODELS[0].amiga && <ViewSwitch view={view} setView={setView} />}
			{PROFILES[0].$amiga && PROFILES.length > 1 && <>
				<Section id="frames" title="Frames" brief={`Frame ${frame + 1} of ${PROFILES.length}`} {...section}>
				<div class={`${styles.frames} ${collapsed.includes('details') ? styles.frames_large : ''}`}>
					{PROFILES.map((PROFILE, fr) => <div class={styles.frame}>
						<img style={{border: '2px solid ' + (fr === frame ? 'var(--vscode-focusBorder)' : 'transparent'), opacity: fr < numFramesLoaded ? 1.0 : 0.5 }} onClick={onClickFrame} onMouseEnter={onEnterFrame} onMouseLeave={onLeaveFrame} data={fr.toString()} src={PROFILE.screenshot} alt={`Frame ${fr + 1}`} />
						<div class={styles.label}>{fr + 1}</div>
						<div style={{width: `${100 - (100 * PROFILE.$amiga?.idleCycles / MODELS[0].duration)}%`, backgroundColor: cpuColor, height: '5px'}} />
						<div style={{width: `${100 * frameBlitCycles[fr] / (MODELS[0].duration / 2)}%`, backgroundColor: blitColor, height: '5px'}} />
					</div>)}
				</div>
				</Section>
				<div class={styles.tooltip} style={{left: 50, top: 100, visibility: 'hidden'}}>
					<img ref={frameHover} />
				</div>
			</>}
			{inside ? <InsideView key={frame} frame={frame} time={time} setTime={setTime} setFrame={setFrame} origin={origin} setOrigin={setOrigin} /> : <>
			{MODELS[frame].amiga && <Section id="summary" title="Summary" brief={<Summary frame={frame} displayUnit={displayUnit} brief={true} />} {...section}>
				<Summary frame={frame} displayUnit={displayUnit} />
			</Section>}
			<div className={styles.filter}>
				<div className={styles.f}>
					<Filter value={text} placeholder="Filter routines or files" onChange={setFilter}
						foot={<>
							<ToggleButton icon={CaseSensitive} label="Match Case" checked={caseSensitive} onChange={setCaseSensitive} />
							<ToggleButton icon={Regex} label="Use Regular Expression" checked={regex} onChange={setRegex} />
							<UnitSelect value={displayUnit} type={MODELS[0].amiga ? DisplayUnitType.Time : DisplayUnitType.Size} onChange={setDisplayUnit} />
						</>}
					/>
				</div>
			</div>
			<Section id="timeline" title="Timeline" brief={time ? `Time cursor at ${formatValue(time, MODELS[frame].duration, displayUnit)}` : ''} {...section}>
				<div className={styles.rows} style={{flexBasis: `${flameHeight}px`, flexGrow: 0, minHeight: `${flameHeight}px`}}>
					<FlameGraph frame={frame} data={dataFlame} filter={filter} displayUnit={displayUnit} time={time} setTime={setTime} />
				</div>
			</Section>
			{MODELS[0].amiga ? <Section id="details" title="Details" brief="Profiler, Assembly, Screen, Resources, Blitter, Compare, Copper, Registers, Memory" keep={true} grow={true} {...section}><Split sizes={showRight ? [70, 30] : [100]} key={showRight} gutterSize={2} cursor="w-resize" className={styles.split}>
				<Tabs selectedIndex={leftTab} onSelect={(tabIndex) => setLeftTab(tabIndex)} className={styles.tabs}>
					<div style={{ display: "flex", justifyContent: "space-between" }}>
						<TabList>
							<Tab>Profiler</Tab>
							<Tab>Assembly</Tab>
							<Tab>Screen</Tab>
							<Tab>Resources</Tab>
							<Tab>Blitter</Tab>
							<Tab>Compare</Tab>
							{!showRight && (
								<>
									<Tab>Copper</Tab>
									<Tab>Custom Registers</Tab>
									<Tab>Memory</Tab>
								</>
							)}
						</TabList>
						{!showRight && <Button label="Show side panel" onClick={() => setShowRight(true)} icon={Sidebar} />}
					</div>
					<TabPanel style={leftTab === LeftTab.profiler ? { overflow: 'auto', display: 'flex', flexDirection: 'column' } : {}}>
						<TimeView data={dataTable} filter={filter} displayUnit={displayUnit} />
					</TabPanel>
					<TabPanel style={leftTab === LeftTab.assembly ? { overflow: 'hidden', flexGrow: 1, display: 'flex', flexDirection: 'column' } : {}}>
						<ObjdumpView frame={frame} time={time} setMemoryAddr={setMemoryAddr} />
					</TabPanel>
					<TabPanel style={leftTab === LeftTab.screen ? { overflow: 'hidden', flexGrow: 1, display: 'flex', flexDirection: 'column' } : {}}>
						<DeniseView frame={frame} time={time} setTime={setTime} />
					</TabPanel>
					<TabPanel style={leftTab === LeftTab.resources ? { overflow: 'hidden', flexGrow: 1, display: 'flex', flexDirection: 'column' } : {}}>
						<GfxResourcesView frame={frame} time={time} />
					</TabPanel>
					<TabPanel style={{ overflow: 'auto' }}>
						<BlitterList frame={frame} time={time} />
					</TabPanel>
					<TabPanel style={{ overflow: 'auto' }}>
						<CompareView name={comparison?.name} comparison={comparison?.comparison} displayUnit={displayUnit} />
					</TabPanel>
					{!showRight && (
						<>
							<TabPanel style={leftTab === LeftTab.copper ? { overflow: 'hidden', flexGrow: 1, display: 'flex', flexDirection: 'column' } : {}}>
								<CopperView frame={frame} time={time} />
							</TabPanel>
							<TabPanel style={leftTab === LeftTab.customRegs ? { overflow: 'auto' } : {}}>
								<CustomRegsView frame={frame} time={time} setTime={setTime} />
							</TabPanel>
							<TabPanel style={leftTab === LeftTab.memory ? { overflow: 'hidden', flexGrow: 1, display: 'flex', flexDirection: 'column' } : {  overflow: 'auto' }}>
								<MemoryView frame={frame} time={time} memoryAddr={memoryAddr} setMemoryAddr={setMemoryAddr} />
							</TabPanel>
						</>
					)}
				</Tabs>
				{showRight && (
				<Tabs selectedIndex={rightTab} onSelect={(tabIndex) => setRightTab(tabIndex)} className={styles.tabs}>
					<div style={{ display: "flex", justifyContent: "space-between" }}>
						<TabList>
							<Tab>Copper</Tab>
							<Tab>Custom Registers</Tab>
							<Tab>Memory</Tab>
						</TabList>
						{<Button label="Close side panel" onClick={() => setShowRight(false)} icon={Close} />}
					</div>
					<TabPanel style={rightTab === RightTab.copper ? { overflow: 'hidden', flexGrow: 1, display: 'flex', flexDirection: 'column' } : {}}>
						<CopperView frame={frame} time={time} />
					</TabPanel>
					<TabPanel style={rightTab === RightTab.customRegs ? { overflow: 'auto' } : {}}>
						<CustomRegsView frame={frame} time={time} setTime={setTime} />
					</TabPanel>
					<TabPanel style={rightTab === RightTab.memory ? { overflow: 'hidden', flexGrow: 1, display: 'flex', flexDirection: 'column' } : {  overflow: 'auto' }}>
						<MemoryView frame={frame} time={time} memoryAddr={memoryAddr} setMemoryAddr={setMemoryAddr} />
					</TabPanel>
				</Tabs>
				)}
			</Split></Section>
			: <div class={styles.rows}>
				<TimeView data={dataTable} filter={filter} displayUnit={displayUnit} />
			</div>}
			</>}
		</>
	);
};
