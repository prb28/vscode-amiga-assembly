import { print_insn_m68k } from './68k-dis';
import { IAmigaProfileBase } from './types';

const hex = (value: number, size: number) => value.toString(16).padStart(size, '0');

/**
 * Disassembles the code of the program, in the format of objdump: the one that ObjdumpModel reads.
 * The source lines give the beginning of the instructions: data in the code do not shift the next ones.
 */
export function disassembleCode(base: IAmigaProfileBase): string {
	const labels = new Map<number, string>();
	for(const symbol of base.symbols)
		labels.set(symbol.base + symbol.address, symbol.name);
	const locations = new Map<number, { file: string; line: number }>();
	for(const line of base.lines)
		locations.set(line.address, line);

	const out: string[] = [];
	for(const range of base.code) {
		const binary = atob(range.bytes);
		const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
		const starts = range.only ?? [0];
		if(!range.only && !labels.has(range.address))
			out.push(`${hex(range.address, 8)} <code_${hex(range.address, 6)}>:`);
		else if(range.only)
			out.push('', `${hex(range.address, 8)} <[Kickstart]>:`);

		const instruction = (offset: number): number => {
			const address = range.address + offset;
			const label = labels.get(address);
			if(label !== undefined)
				out.push('', `${hex(address, 8)} <${label}>:`);
			const location = locations.get(address);
			if(location)
				out.push(`${location.file}:${location.line}`);
			let { text, len } = print_insn_m68k(bytes.slice(offset, offset + 16), address);
			let end = offset + Math.max(len, 2);
			for(let i = offset + 2; i < end; i += 2) {
				if(labels.has(range.address + i) || locations.has(range.address + i)) {
					// not an instruction: something else begins inside of it
					end = offset + 2;
					len = 0;
					break;
				}
			}
			const words: string[] = [];
			for(let i = offset; i < end && i + 1 < bytes.length; i += 2)
				words.push(hex((bytes[i] << 8) | bytes[i + 1], 4));
			if(len <= 0)
				text = `.short 0x${words[0]}`;
			out.push(` ${address.toString(16)}:\t${words.join(' ')} \t${text}`);
			return end;
		};

		if(range.only) {
			for(const address of starts)
				instruction(address - range.address);
		} else {
			for(let offset = 0; offset + 1 < bytes.length;)
				offset = instruction(offset);
		}
	}
	return out.join('\n');
}
