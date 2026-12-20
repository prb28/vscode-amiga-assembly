import type { WaitKind } from '../../waits';
import { WAIT_NAMES } from '../../profileSummary';
import { IProfileModel } from './model';

/** Categorical colors, in their fixed order. They are readable with a dark ink, on a light or dark background */
export const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
/** Routines after the most expensive ones */
const OTHER = '#b3ada3';
/** Code that is not in the program: Kickstart, interrupts... */
const SYSTEM = '#858585';
/** The CPU does nothing useful: paler than the routines */
export const waitColors: Record<WaitKind, string> = { blitter: '#b9c98a', idle: '#c9ced6' };
export const WORK_COLOR = SERIES[0];
/** The CPU cannot work: the blitter keeps the bus. The color of the refused slots in the view Inside the Amiga */
export const STOPPED_COLOR = '#e5484d';
export const INK = '#0b0b0b';

const isSystem = (name: string) => name.startsWith('[');

const colors = new Map<string, string>();

/**
 * Gives a color to the most expensive routines of the capture.
 * A routine keeps its color in all the frames and views: a frame loaded later does not change those already given.
 */
export function assignRoutineColors(model: IProfileModel): void {
	const totals = new Map<string, number>();
	for(const { callFrame, aggregateTime } of model.locations) {
		const name = callFrame.functionName;
		if(callFrame.lineNumber >= 0 && !isSystem(name) && !colors.has(name))
			totals.set(name, (totals.get(name) ?? 0) + aggregateTime);
	}
	for(const [name] of [...totals].sort((a, b) => b[1] - a[1])) {
		if(colors.size >= SERIES.length)
			break;
		colors.set(name, SERIES[colors.size]);
	}
}

export const routineColor = (name: string): string => {
	switch(name) {
		case WAIT_NAMES.blitter: return waitColors.blitter;
		case WAIT_NAMES.idle: return waitColors.idle;
		default: return isSystem(name) ? SYSTEM : colors.get(name) ?? OTHER;
	}
};

/** #RRGGBB to the 0xAABBGGRR used by the canvases */
export function toAbgr(color: string): number {
	const rgb = parseInt(color.slice(1), 16);
	return (0xff000000 | ((rgb & 0xff) << 16) | (rgb & 0xff00) | (rgb >> 16)) >>> 0;
}
