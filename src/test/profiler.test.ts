import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { Uri } from 'vscode';
import { Hunk, HunkType, MemoryType } from 'uae-dap/out/src/amigaHunkParser';
import { CallNode, CallStackTracer, callTarget } from '../profiler/callStacks';
import { checkCpuCycles, profilePacket } from '../profiler/capture';
import { recoverMissingPcs } from '../profiler/pcRecovery';
import { lineCostText, routineCostText } from '../profiler/profileAnnotations';
import { FrameProfile, ProfileBuilder, profileFiles } from '../profiler/profileBuilder';
import { captureCopperlineProfile, profilerOf } from '../profiler/profileCommand';
import { compareWithAnother, profilePage } from '../profiler/profileEditor';
import { CapturedFrame, DMA_HPOS, DMA_VPOS, DmaRecord, ProfileFile, Sample } from '../profiler/profileFile';
import { listProfiles, newProfilePath } from '../profiler/profileStore';
import { compareProfiles, LineSummary, ProfileSummary } from '../profiler/profileSummary';
import { ProgramSymbols } from '../profiler/programSymbols';
import { findWaits } from '../profiler/waits';
import * as temp from './temp';

const USER = 0;
const SUPERVISOR = 0x2000;
const CODE = 0x1000;
const CODE_2 = 0x2000;

/** main: bsr.s sub / nop ; sub: nop / rts ; second hunk: nop */
const MEMORY = new Map<number, number>([
    [CODE, 0x6102], [CODE + 2, 0x4e71], [CODE + 4, 0x4e71], [CODE + 6, 0x4e75], [CODE_2, 0x4e71],
]);
const readWord = (address: number) => MEMORY.get(address);

function sample(pc: number | undefined, sp: number, sr = USER, cycles = 4, irq = false): Sample {
    const registers = new Uint32Array(17);
    registers[15] = sp;
    registers[16] = sr;
    return { pc, irq, cycles, registers, sp, sr };
}

function hunk(index: number, symbols: [string, number][], lines: [number, number][]): Hunk {
    return {
        index, hunkType: HunkType.CODE, fileOffset: 0, memType: MemoryType.CHIP, allocSize: 16, reloc32: [],
        symbols: symbols.map(([name, offset]) => ({ name, offset })),
        lineDebugInfo: [{ sourceFilename: 'prof.s', baseOffset: 0, lines: lines.map(([line, offset]) => ({ line, offset })) }],
    };
}
const HUNKS = [
    hunk(0, [['main', 0], ['sub', 4]], [[1, 0], [2, 2], [4, 4], [5, 6]]),
    hunk(1, [['other', 0]], [[9, 0]]),
];

/** Place in the file of FS-UAE of the first record of the second line: it has 288 records per line, 29 of 256 are not written */
const FS_UAE_SECOND_LINE = 288 - 29;

/** A capture, as the emulators write it */
function captureFile(samples: [pc: number | undefined, cycles: number, sp: number][], dmaRecordSize: number): Buffer {
    const u32 = (...values: number[]) => {
        const buffer = Buffer.alloc(values.length * 4);
        values.forEach((v, i) => buffer.writeUInt32LE(v >>> 0, i * 4));
        return buffer;
    };
    const chipMem = Buffer.alloc(0x3000);
    MEMORY.forEach((word, address) => chipMem.writeUInt16BE(word, address));
    const dma = Buffer.alloc(dmaRecordSize * DMA_HPOS * DMA_VPOS, 0);
    const start = dmaRecordSize - 58;
    for (let i = 0, o = start; o < dma.length; i++, o += dmaRecordSize) {
        dma.writeUInt16LE(0xffff, o);
        if (start > 0) {
            // FS-UAE: position of the record, -1 when it is not used, or free (one in three here)
            const place = Math.floor(i / DMA_HPOS) * 256 + (i % DMA_HPOS);
            const used = place % 288 < DMA_HPOS && i % 3 !== 0;
            dma.writeInt32LE(used ? place % 288 : -1, o - start);
            dma.writeInt32LE(used ? Math.floor(place / 288) : 0, o - start + 4);
        }
    }
    // second line, cycle 5
    const second = (start > 0 ? FS_UAE_SECOND_LINE : DMA_HPOS) + 5;
    dma.writeUInt16LE(0x180, second * dmaRecordSize + start);
    dma.writeUInt16LE(0x1002, start);
    dma.writeUInt32LE(CODE + 2, start + 12);
    dma.writeInt16LE(2, start + 29);
    const words = samples.flatMap(([pc, cycles, sp]) => [
        ...(pc === undefined ? [] : [pc]), 0xffffffff - cycles, ...new Array(15).fill(0), sp, USER,
    ]);
    return Buffer.concat([
        u32(1, 2, CODE, CODE_2, 1, 2, 3, 4),
        u32(0), u32(chipMem.length), chipMem, u32(0),
        u32(28375160, 256),
        u32(520), Buffer.alloc(520), u32(0),
        u32(dmaRecordSize, DMA_HPOS * DMA_VPOS), dma,
        u32(52, 0), u32(0, 0),
        u32(words.length), u32(...words),
        u32(4, 1), Buffer.from('abcd'),
    ]);
}

const depth = (node: CallNode): number => (node.parent ? 1 + depth(node.parent) : 0);

function costs(profile: FrameProfile): Record<string, number> {
    const result: Record<string, number> = {};
    const visit = (id: number, parents: string) => {
        const node = profile.nodes[id - 1];
        const name = `${parents}/${node.callFrame.functionName}`;
        if (node.hitCount) {
            result[name] = node.hitCount;
        }
        node.children.forEach((child) => visit(child, name));
    };
    profile.nodes[0].children.forEach((child) => visit(child, ''));
    return result;
}

describe('Profiler', () => {
    describe('Call targets', () => {
        const registers = new Array(17).fill(0);
        registers[1] = 0xffff0008; // d1.w = 8
        registers[8] = 0x5000; // a0
        registers[14] = 0x8000; // a6
        const target = (...words: number[]) => callTarget(0x100, registers, (a) => words[(a - 0x100) / 2]);
        it('Should find the target of BSR', () => {
            expect(target(0x61fe)).to.equal(0x100);
            expect(target(0x6100, 0x0010)).to.equal(0x112);
            expect(target(0x61ff, 0x0001, 0x0000)).to.equal(0x10102);
        });
        it('Should find the target of JSR', () => {
            expect(target(0x4e90)).to.equal(0x5000); // (a0)
            expect(target(0x4eae, 0xff7c)).to.equal(0x8000 - 132); // -132(a6)
            expect(target(0x4eb9, 0x0001, 0x2345 - 1)).to.equal(0x12344); // abs.l
            expect(target(0x4eba, 0xfffe)).to.equal(0x100); // -2(pc)
            expect(target(0x4eb0, 0x1002)).to.equal(0x500a); // 2(a0,d1.w)
        });
        it('Should ignore the other instructions, and an unknown memory', () => {
            expect(target(0x4e75)).to.equal(undefined);
            expect(target(0x4eb9, 1)).to.equal(undefined);
        });
    });

    describe('Call stacks', () => {
        it('Should follow the calls, and a routine that uses the stack', () => {
            const traced = new CallStackTracer(readWord).trace([
                sample(CODE, 100), sample(CODE + 4, 96), sample(CODE + 4, 36), sample(CODE + 6, 96), sample(CODE + 2, 100),
            ]);
            expect(traced.map(({ node }) => depth(node))).to.eql([0, 1, 1, 1, 0]);
            expect(traced[1].node.entry).to.equal(CODE + 4);
        });
        it('Should find the caller when the capture begins in a routine', () => {
            const traced = new CallStackTracer(readWord).trace([sample(CODE + 6, 96), sample(CODE + 2, 100)]);
            expect(depth(traced[0].node)).to.equal(1);
            expect(traced[0].node.parent).to.equal(traced[1].node);
        });
        it('Should not attribute an interrupt to the interrupted routine', () => {
            const traced = new CallStackTracer(readWord).trace([
                sample(CODE, 100), sample(CODE + 4, 96),
                sample(0xf80000, 5000, SUPERVISOR | 0x300), sample(0xf80002, 5000, SUPERVISOR | 0x300),
                sample(CODE + 6, 96), sample(CODE + 2, 100),
            ]);
            expect(traced.map(({ node }) => depth(node))).to.eql([0, 1, 0, 0, 1, 0]);
            expect(traced[4].node).to.equal(traced[1].node);
        });
        it('Should keep the calls of each task', () => {
            const traced = new CallStackTracer(readWord).trace([
                sample(CODE, 100), sample(CODE + 4, 96),
                sample(0xf80000, 5000, SUPERVISOR), sample(0xf81000, 90000),
                sample(0xf80000, 5000, SUPERVISOR), sample(CODE + 6, 96),
            ]);
            expect(depth(traced[3].node)).to.equal(0);
            expect(traced[5].node).to.equal(traced[1].node);
        });
    });

    describe('Missing PCs', () => {
        /** Instructions of 4 cycles (2 DMA cycles): each one reads the second word of the next one */
        const frame = (offset: number, count = 60, wrongReads = false): CapturedFrame => {
            const samples: Sample[] = [];
            const dmaRecords: DmaRecord[] = new Array(400).fill({});
            for (let i = 0; i < count; i++) {
                const pc = CODE + i * 2;
                samples.push(sample(i % 10 === 5 ? undefined : pc, 100));
                dmaRecords[i * 2 + offset / 2] = { reg: 0x1002, type: 2, extra: 0, addr: pc + 4 + (wrongReads ? (i % 3) * 2 : 0) };
            }
            return { samples, dmaRecords } as unknown as CapturedFrame;
        };
        it('Should find them, at any position of the first sample', () => {
            for (const offset of [0, 18]) {
                const captured = frame(offset);
                expect(recoverMissingPcs(captured)).to.equal(true);
                captured.samples.forEach(({ pc }, i) => expect(pc).to.equal(CODE + i * 2));
            }
        });
        it('Should not use reads that do not match the known PCs', () => {
            const captured = frame(0, 60, true);
            expect(recoverMissingPcs(captured)).to.equal(false);
            expect(captured.samples[5].pc).to.equal(undefined);
        });
        it('Should not use reads that cannot be checked', () => {
            expect(recoverMissingPcs(frame(0, 12))).to.equal(false);
        });
    });

    describe('Waits', () => {
        /** Runs a loop several times, between two other instructions, and returns the kinds found */
        const waitsOf = (words: number[], pcs: number[], change: (registers: Uint32Array, turn: number) => void = () => undefined) => {
            const turns = 4;
            const samples = [sample(CODE - 2, 100)];
            for (let turn = 0; turn < turns; turn++) {
                for (const pc of pcs) {
                    const s = sample(CODE + pc, 100);
                    s.registers[8] = 0x5000; // a0
                    s.registers[13] = 0xdff000; // a5
                    change(s.registers, turn);
                    samples.push(s);
                }
            }
            samples.push(sample(CODE + words.length * 2, 100));
            const node: CallNode = {};
            const read = (address: number) => (address === CODE - 2 ? 0x4e71 : words[(address - CODE) / 2]);
            const waits = findWaits([samples.map((s) => ({ sample: s, node }))], read);
            const inLoop = new Set(samples.slice(1, -1).map((s) => waits.get(s)));
            expect(waits.get(samples[0])).to.equal(undefined);
            expect(waits.get(samples[samples.length - 1])).to.equal(undefined);
            expect(inLoop.size, 'all the turns have the same kind').to.equal(1);
            return [...inLoop][0];
        };
        it('Should find the waits for the blitter', () => {
            expect(waitsOf([0x082d, 6, 2, 0x66f8], [0, 6])).to.equal('blitter'); // btst #6,2(a5) / bne.s
            expect(waitsOf([0x0839, 6, 0x00df, 0xf002, 0x66f6], [0, 8])).to.equal('blitter'); // btst #6,$dff002
            // tst.b $bfe001 / btst #14-8,$dff002 / bne.s
            expect(waitsOf([0x4a39, 0x00bf, 0xe001, 0x0839, 6, 0x00df, 0xf002, 0x66f0], [0, 6, 14])).to.equal('blitter');
        });
        it('Should find the waits for the beam, whose registers change', () => {
            // move.l 4(a5),d1 / lsr.l #1,d1 / lsr.w #7,d1 / cmp.w d0,d1 / bne.s
            const words = [0x222d, 4, 0xe289, 0xee49, 0xb240, 0x66f4];
            expect(waitsOf(words, [0, 4, 6, 8, 10], (r, turn) => (r[1] = turn))).to.equal('idle');
        });
        it('Should find the waits for an interrupt', () => {
            expect(waitsOf([0x4a50, 0x67fc], [0, 2])).to.equal('idle'); // tst.w (a0) / beq.s
            expect(waitsOf([0x60fe], [0])).to.equal('idle'); // bra.s to itself
        });
        it('Should not take a computation or a delay for a wait', () => {
            // add.w (a0)+,d0 / dbf d7
            const sum = (r: Uint32Array, turn: number) => { r[8] += turn * 2; r[7] = 9 - turn; };
            expect(waitsOf([0xd058, 0x51cf, 0xfffc], [0, 2], sum)).to.equal(undefined);
            expect(waitsOf([0x51cf, 0xfffe], [0], (r, turn) => (r[7] = 9 - turn))).to.equal(undefined); // dbf d7
            expect(waitsOf([0x30ad, 6, 0x60fa], [0, 4])).to.equal(undefined); // move.w 6(a5),(a0) / bra.s
        });
        it('Should find a wait cut by an interrupt, and STOP', () => {
            const words = new Map([[CODE, 0x4a50], [CODE + 2, 0x67fc], [CODE_2, 0x4e71], [CODE_2 + 2, 0x4e72]]);
            const loop: CallNode = {};
            const interrupt: CallNode = {};
            const trace = [CODE, CODE_2, CODE + 2, CODE, CODE + 2, CODE_2 + 2].map((pc) => ({
                sample: sample(pc, 100), node: pc >= CODE_2 ? interrupt : loop,
            }));
            const waits = findWaits([trace.slice(0, 2), trace.slice(2)], (a) => words.get(a));
            expect(trace.map((t) => waits.get(t.sample))).to.eql(['idle', undefined, 'idle', 'idle', 'idle', 'idle']);
        });
    });

    describe('Comparison', () => {
        const line = (number: number, text: string | undefined, cycles: number, routine = 'draw'): LineSummary =>
            ({ routine, file: 'C:\\a\\prof.s', line: number, text, cycles, hits: 10 });
        const summary = (frames: number, self: number, blitterWait: number, lines: LineSummary[]): ProfileSummary => ({
            frames, lines,
            cpu: { work: self, blitterWait, idle: 1000 * frames - self - blitterWait },
            routines: [{ name: 'draw', file: 'C:\\a\\prof.s', line: 1, self, blitterWait, total: self + blitterWait }],
        });
        it('Should compare the average of the frames', () => {
            const { cpu, routines, frames } = compareProfiles(summary(2, 1000, 400, []), summary(1, 300, 200, []));
            expect(frames).to.eql({ before: 2, after: 1 });
            expect(cpu).to.eql({
                before: { work: 500, blitterWait: 200, idle: 300 }, after: { work: 300, blitterWait: 200, idle: 500 },
            });
            expect(routines[0]).to.deep.include({
                name: 'draw', before: { self: 500, blitterWait: 200, total: 700 }, after: { self: 300, blitterWait: 200, total: 500 },
            });
        });
        it('Should find the lines that moved, the biggest change first', () => {
            const before = summary(1, 0, 0, [
                line(10, ' mulu  #40,d1 ; slow', 700), line(11, ' add.w d1,d0', 100), line(12, ' dbf d7,.loop', 50), line(20, ' dbf d7,.loop', 300),
            ]);
            const after = summary(1, 0, 0, [
                line(15, ' move.w (a0,d1.w),d1', 140), line(16, ' add.w  d1,d0 ; new comment', 200), line(17, ' dbf d7,.loop', 50), line(25, ' dbf d7,.loop', 250),
            ]);
            expect(compareProfiles(before, after).lines.map((l) => [l.line, l.before?.cycles, l.after?.cycles])).to.eql([
                [10, 700, undefined], [15, undefined, 140], [16, 100, 200], [25, 300, 250],
            ]);
        });
        it('Should ignore the noise', () => {
            const at = (cycles: number) => summary(1, 0, 0, [line(1, 'nop', cycles)]);
            expect(compareProfiles(at(100), at(110)).lines).to.eql([]);
            expect(compareProfiles(at(50000), at(50200)).lines).to.eql([]);
            expect(compareProfiles(at(50000), at(49000)).lines).to.have.length(1);
        });
        it('Should read the older profiles, and send the differences to the viewer', async () => {
            temp.track();
            const root = temp.mkdirSync('profiles');
            const write = (directory: string, content: object) => {
                fs.mkdirSync(path.join(root, directory));
                fs.writeFileSync(path.join(root, directory, 'profile.amigaprofile'), JSON.stringify(content));
            };
            write('2026-12-19-10-00-00 demo', { summary: summary(1, 500, 0, []) });
            write('2026-12-19-11-30-00 demo', { summary: summary(1, 300, 0, []) });
            write('2026-12-18-09-00-00', {});
            fs.mkdirSync(path.join(root, '2026-12-19-12-00-00 failed'));
            const profiles = await listProfiles(root);
            expect(profiles.map(({ program, date }) => [program, date.toISOString()])).to.eql([
                ['demo', '2026-12-19T11:30:00.000Z'], ['demo', '2026-12-19T10:00:00.000Z'], ['', '2026-12-18T09:00:00.000Z'],
            ]);
            const messages: { type: string; name: string; comparison: ReturnType<typeof compareProfiles> }[] = [];
            const webview = { postMessage: async (message: (typeof messages)[0]) => messages.push(message) > 0 };
            await compareWithAnother(Uri.file(profiles[0].file), webview, async () => ({ file: profiles[1].file, name: 'old' }));
            expect(messages).to.have.length(1);
            expect(messages[0]).to.include({ type: 'comparison', name: 'old' });
            expect(messages[0].comparison.cpu.after.work - messages[0].comparison.cpu.before.work).to.equal(-200);
        });
        it('Should put the name of the program in the path of a profile', () => {
            const directory = path.basename(path.dirname(newProfilePath('C:\\a b\\dh0\\my demo', new Date('2026-12-19T10:00:00Z'))));
            expect(directory).to.equal('2026-12-19-10-00-00 my_demo');
        });
    });

    describe('Symbols', () => {
        const symbols = new ProgramSymbols(HUNKS, [CODE, CODE_2]);
        it('Should find the symbols and the lines in their hunk', () => {
            expect(symbols.symbolAt(CODE + 2)?.name).to.equal('main');
            expect(symbols.symbolAt(CODE + 6)?.name).to.equal('sub');
            expect(symbols.symbolAt(CODE_2)?.name).to.equal('other');
            expect(symbols.symbolAt(CODE + 16)).to.equal(undefined);
            expect(symbols.lineAt(CODE + 6)?.line).to.equal(5);
            expect(symbols.lineAt(CODE - 2)).to.equal(undefined);
        });
        it('Should give their size', () => {
            expect(symbols.symbols.map(({ name, size }) => [name, size])).to.eql([['main', 4], ['sub', 12], ['other', 16]]);
        });
    });

    describe('Capture', () => {
        for (const [emulator, size] of [['WinUAE', 58], ['FS-UAE', 70]] as [string, number][]) {
            it(`Should build a profile from a file of ${emulator}`, () => {
                const file = new ProfileFile(captureFile([[0, 18, 100], [4, 4, 96], [6, 16, 96], [2, 4, 100]], size));
                expect(file.sections).to.eql([CODE, CODE_2]);
                expect(file.frames[0].dmaRecords).to.have.length(DMA_HPOS * DMA_VPOS);
                expect(file.frames[0].dmaRecords[0]).to.include({ reg: 0x1002, addr: CODE + 2, type: 2 });
                expect(file.frames[0].dmaRecords.findIndex(({ reg }) => reg === 0x180)).to.equal(DMA_HPOS + 5);
                // only the file of FS-UAE is incomplete
                expect(file.frames[0].dmaRecords[DMA_HPOS * DMA_VPOS - 1].missing).to.equal(size === 70 ? true : undefined);
                const missing = (line: number) => file.frames[0].dmaRecords.slice(line * DMA_HPOS, (line + 1) * DMA_HPOS).filter((r) => r.missing).length;
                expect([0, 1, 2, 100].map(missing)).to.eql(size === 70 ? [0, 29, 29, 29] : [0, 0, 0, 0]);
                expect(file.frames[0].screenshot).to.equal('data:image/png;base64,YWJjZA==');
                const [profile] = new ProfileBuilder(file, new ProgramSymbols(HUNKS, file.sections)).build();
                expect(costs(profile)).to.eql({ '/main': 22, '/main/sub': 20 });
                expect(profile.endTime).to.equal(42);
                expect(profile.$amiga.waits).to.eql({ blitter: 0, idle: 0 });
                expect(profile.$amiga.lineCosts.map(({ line, cycles, hits }) => [line, cycles, hits])).to.eql([
                    [1, 18, 1], [4, 4, 1], [5, 16, 1], [2, 4, 1],
                ]);
                const builder = new ProfileBuilder(file, new ProgramSymbols(HUNKS, file.sections));
                const { frames, cpu, routines, lines } = builder.summarize(builder.build());
                expect([frames, cpu]).to.eql([1, { work: 42, blitterWait: 0, idle: 0 }]);
                expect(routines.map(({ name, self, total }) => [name, self, total])).to.eql([['main', 22, 42], ['sub', 20, 20]]);
                expect(lines.map(({ routine, line, cycles }) => [routine, line, cycles])).to.eql([
                    ['main', 1, 18], ['sub', 4, 4], ['sub', 5, 16], ['main', 2, 4],
                ]);
            });
        }
        it('Should reject an unknown format', () => {
            expect(() => new ProfileFile(captureFile([], 64))).to.throw(/Unsupported profile format/);
            expect(() => new ProfileFile(captureFile([], 58).subarray(0, 5000))).to.throw();
        });
        it('Should explain a capture without the cycles of the CPU', () => {
            // What the emulators write for a 68040 or 68060
            expect(() => checkCpuCycles(new ProfileFile(captureFile([], 58)))).to.throw(/68030 or older/);
            expect(() => checkCpuCycles(new ProfileFile(captureFile([[0, 0, 100]], 70)))).to.throw(/68030 or older/);
            checkCpuCycles(new ProfileFile(captureFile([[0, 4, 100]], 58)));
        });
        it('Should write a file for each frame', () => {
            const file = new ProfileFile(captureFile([[0, 4, 100]], 58));
            const [profile] = new ProfileBuilder(file, new ProgramSymbols(HUNKS, file.sections)).build();
            const files = [...profileFiles([profile, profile], 'p')];
            expect(files.map(([name]) => name)).to.eql(['p.amigaprofile', 'p_01.amigaprofile']);
            expect(JSON.parse(files[0][1])).to.include({ $id: 'IAmigaProfileSplit', numFrames: 2 });
        });
        it('Should refuse a command longer than the buffer of the emulator', () => {
            const packet = profilePacket(3, 'C:\\tmp\\p');
            expect(Buffer.from(packet.replace('qRcmd,', ''), 'hex').toString()).to.equal('profile 3 "" "C:/tmp/p"');
            expect(() => profilePacket(1, path.join('/', 'd'.repeat(250), 'p'))).to.throw(/too long/);
        });
    });

    describe('User interface', () => {
        it('Should only profile with the emulators that can do it', () => {
            const config = { type: 'amiga-assembly', name: 'n', request: 'launch' };
            expect(profilerOf({ ...config, emulatorType: 'fs-uae' })).to.equal('uae');
            expect(profilerOf({ ...config, emulatorType: 'copperline' })).to.equal('copperline');
            expect(() => profilerOf({ ...config, emulatorType: 'winuae6' })).to.throw(/official WinUAE/);
            expect(() => profilerOf({ ...config, noDebug: true })).to.throw(/debugger/);
            expect(() => profilerOf({ ...config, debugServer: 4711 })).to.throw(/debugServer/);
        });
        it('Should pause a program running in Copperline during the capture', async () => {
            const calls: string[] = [];
            let refusals = 2;
            const request = async (command: string) => {
                calls.push(command);
                if (command === 'copperline/profile' && refusals-- > 0) {
                    throw new Error('the machine is running; pause it first');
                }
                return { path: 'p' };
            };
            const resume = async () => calls.push('resume');
            expect(await captureCopperlineProfile(request, resume, 1)).to.deep.equal({ path: 'p' });
            expect(calls).to.deep.equal(['copperline/profile', 'pause', 'copperline/profile', 'copperline/profile', 'resume']);
            // Already paused: stays paused
            calls.length = 0;
            await captureCopperlineProfile(request, resume, 1);
            expect(calls).to.deep.equal(['copperline/profile']);
        });
        it('Should show the cost of a line', () => {
            expect(lineCostText({ file: 'f', line: 1, cycles: 1200, hits: 30, share: 0.844 })).to.equal('0.84% | 1200 cycles | 30x');
        });
        it('Should tell what a line or a routine waits for', () => {
            const cost = { file: 'f', line: 1, cycles: 1000, hits: 9, share: 1 };
            expect(lineCostText({ ...cost, wait: 'blitter', waitCycles: 900 })).to.match(/9x \| waiting for the blitter$/);
            expect(lineCostText({ ...cost, wait: 'idle', waitCycles: 1000 })).to.match(/9x \| idle$/);
            expect(lineCostText({ ...cost, wait: 'idle', waitCycles: 100 })).to.match(/9x$/);
            expect(routineCostText({ file: 'f', line: 1, self: 5.6, blitterWait: 49.45, total: 55.05 }))
                .to.equal('5.60% self, 49.45% waiting for the blitter, 55.05% total');
            expect(routineCostText({ file: 'f', line: 1, self: 5.6, total: 5.6 })).to.equal('5.60% self, 5.60% total');
        });
        it('Should not let the path of a file add HTML', () => {
            expect(profilePage('src', 'script.js', 'file:///</script><script>')).to.not.contain('file:///</script>');
        });
        it('Should keep the collapsed areas of the last profile', () => {
            expect(profilePage('src', 'script.js', 'file:///p', ['frames'])).to.contain('COLLAPSED = ["frames"]');
            expect(profilePage('src', 'script.js', 'file:///p')).to.contain('COLLAPSED = []');
        });
    });
});
