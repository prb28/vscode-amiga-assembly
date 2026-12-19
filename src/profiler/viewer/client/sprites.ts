import { DmaRecord, GfxResource, GfxResourceFlags, GfxResourceType } from '../backend/profile_types';
import { DmaTypes, IScreen, ScreenType } from './dma';

const SPRITES = 8;
const SPR0POS = 0x140;
const FMODE = 0x1fc;
/** Color registers of the sprites */
const FIRST_COLOR = 16;

interface Header {
	address: number;
	vstart: number;
	height: number;
	attached: boolean;
}

/** Images displayed by a sprite channel: there are several ones when it is reused down the screen */
function readHeaders(sprite: number, dmaRecords: DmaRecord[]): Header[] {
	const headers: Header[] = [];
	const posRegister = SPR0POS + sprite * 8;
	let pos: DmaRecord;
	for(const record of dmaRecords) {
		if(record.type !== DmaTypes.SPRITE)
			continue;
		if(record.reg === posRegister) {
			pos = record;
		} else if(record.reg === posRegister + 2 && pos) {
			const ctl = record.dat;
			const vstart = ((pos.dat >>> 8) & 0xff) | ((ctl & 4) << 6);
			const vstop = ((ctl >>> 8) & 0xff) | ((ctl & 2) << 7);
			if(vstop > vstart)
				headers.push({ address: pos.addr, vstart, height: vstop - vstart, attached: (ctl & 0x80) !== 0 });
			pos = undefined;
		}
	}
	return headers;
}

/** The sprites displayed during a frame, found with the DMA: the program does not have to declare them */
export function getSprites(dmaRecords: DmaRecord[], customRegs: number[]): { resource: GfxResource; screen: IScreen }[] {
	// words read at once: 2 or 4 for the 32 and 64 pixels sprites of AGA
	const words = [1, 2, 2, 4][((customRegs[FMODE >>> 1] ?? 0) >>> 2) & 3];
	const width = 16 * words;
	const planesOf = ({ address }: Header) => [address + words * 4, address + words * 6];
	const sprites: ReturnType<typeof getSprites> = [];

	const add = (channels: string, header: Header, planes: number[], paletteBase: number) => {
		const name = `Sprite ${channels}`;
		const uses = sprites.filter(({ resource }) => resource.name.startsWith(`*${name}`)).length;
		sprites.push({
			resource: {
				address: header.address,
				size: (header.height + 1) * words * 4 * (planes.length / 2),
				name: uses ? `*${name} #${uses + 1}*` : `*${name}*`,
				type: GfxResourceType.sprite,
				flags: GfxResourceFlags.none,
				bitmap: { width, height: header.height, numPlanes: planes.length },
			},
			screen: {
				type: ScreenType.sprite, width, height: header.height, planes,
				modulos: [words * 2, words * 2], hires: false, ham: false, paletteBase,
			},
		});
	};

	for(let sprite = 0; sprite < SPRITES; sprite += 2) {
		const even = readHeaders(sprite, dmaRecords);
		const odd = readHeaders(sprite + 1, dmaRecords);
		const paletteBase = FIRST_COLOR + sprite * 2;
		for(const header of even) {
			// attached sprites: a single image of 15 colors
			const other = odd.findIndex((o) => o.attached && o.vstart === header.vstart && o.height === header.height);
			if(other !== -1) {
				const [attached] = odd.splice(other, 1);
				add(`${sprite}+${sprite + 1}`, header, [...planesOf(header), ...planesOf(attached)], FIRST_COLOR);
			} else {
				add(`${sprite}`, header, planesOf(header), paletteBase);
			}
		}
		for(const header of odd)
			add(`${sprite + 1}`, header, planesOf(header), paletteBase);
	}
	return sprites;
}
