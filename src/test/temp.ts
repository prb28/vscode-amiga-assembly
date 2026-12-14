import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** Directories to delete when the process exits */
const trackedDirs: string[] = [];
let tracking = false;

/** Deletes, when the process exits, the directories created from now on */
export function track(): void {
    if (!tracking) {
        tracking = true;
        process.once('exit', () => {
            for (const dir of trackedDirs) {
                try {
                    fs.rmSync(dir, { recursive: true, force: true });
                } catch {
                    // a file may still be in use: the system will clean it
                }
            }
        });
    }
}

/**
 * Creates a temporary directory
 * @param prefix Prefix of the directory name
 * @returns Path of the directory
 */
export function mkdirSync(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    if (tracking) {
        trackedDirs.push(dir);
    }
    return dir;
}
