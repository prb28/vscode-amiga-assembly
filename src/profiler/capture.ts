import { randomBytes } from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { GdbClient } from 'uae-dap/out/src/gdbClient';
import { ProfileFile } from './profileFile';

export const MAX_PROFILE_FRAMES = 100;
/** Size of the buffer where the GDB server receives a packet: a longer one is ignored, without any reply */
const MAX_PACKET_SIZE = 511;
const MEMORY_CHUNK_SIZE = 1024;

/** Gives access to the protected method of the client */
type GdbRequest = { request(text: string, expected: RegExp): Promise<string> };

/**
 * @throws an error for the user when the emulator did not count the cycles of the CPU
 */
export function checkCpuCycles(file: Pick<ProfileFile, 'frames'>): void {
    if (!file.frames.some(({ samples }) => samples.some(({ cycles }) => cycles > 0))) {
        throw new Error(
            'The emulator did not count the cycles of the CPU: it only does it when the CPU is emulated cycle by cycle, ' +
            "which is not possible with a 68040 or 68060. To profile, choose a 68030 or older 'cpu' in the 'machine' of the " +
            'launch configuration, and remove the options of emulatorArgs that make the CPU faster.'
        );
    }
}

/** Packet asking for a capture */
export function profilePacket(frames: number, outputFile: string): string {
    // The unwind file is empty: the calls are found with the trace of the instructions
    const command = `profile ${frames} "" "${outputFile.replace(/\\/g, '/')}"`;
    const packet = `qRcmd,${Buffer.from(command, 'utf8').toString('hex')}`;
    if (packet.length + 4 > MAX_PACKET_SIZE) {
        throw new Error(`The path of the temporary directory is too long for the emulator: ${path.dirname(outputFile)}`);
    }
    return packet;
}

/**
 * Captures the next frames. The emulator must be stopped, and is stopped again after the capture.
 */
export async function captureProfile(gdb: GdbClient, frames: number): Promise<ProfileFile> {
    const outputFile = path.join(os.tmpdir(), `amprof-${randomBytes(4).toString('hex')}`);
    const count = Math.max(1, Math.min(MAX_PROFILE_FRAMES, Math.floor(frames) || 1));
    try {
        // Messages are received before the reply: GdbClient.monitor would take the first one for the reply
        await (gdb as unknown as GdbRequest).request(profilePacket(count, outputFile), /^OK$/);
        return new ProfileFile(await fs.readFile(outputFile));
    } finally {
        await fs.rm(outputFile, { force: true });
    }
}

export async function readMemory(gdb: GdbClient, address: number, size: number): Promise<Buffer> {
    const chunks: string[] = [];
    for (let offset = 0; offset < size; offset += MEMORY_CHUNK_SIZE) {
        chunks.push(await gdb.readMemory(address + offset, Math.min(MEMORY_CHUNK_SIZE, size - offset)));
    }
    return Buffer.from(chunks.join(''), 'hex');
}
