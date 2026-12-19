import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { ProfileSummary } from './profileSummary';

const PROFILE_NAME = 'profile';
export const PROFILE_EXTENSION = '.amigaprofile';

const profilesDirectory = () => path.join(os.tmpdir(), 'amiga-assembly-profiles');

export interface StoredProfile {
    file: string;
    program: string;
    date: Date;
}

/**
 * Path of the files of a new profile, without extension
 * @param program Path of the program
 */
export function newProfilePath(program = '', now = new Date()): string {
    const date = now.toISOString().replace(/[:T]/g, '-').replace(/\..*$/, '');
    const name = program.replace(/^.*[\\/]/, '').replace(/[^\w.-]/g, '_');
    return path.join(profilesDirectory(), name ? `${date} ${name}` : date, PROFILE_NAME);
}

/** Profiles captured before, the most recent first */
export async function listProfiles(directory = profilesDirectory()): Promise<StoredProfile[]> {
    const profiles: StoredProfile[] = [];
    for (const name of await fs.readdir(directory).catch((): string[] => [])) {
        const match = /^(\d{4}-\d\d-\d\d)-(\d\d)-(\d\d)-(\d\d)(?: (.*))?$/.exec(name);
        const file = path.join(directory, name, PROFILE_NAME + PROFILE_EXTENSION);
        // The directory stays when a capture fails
        if (match && (await fs.stat(file).catch(() => undefined))) {
            const [, day, hours, minutes, seconds, program = ''] = match;
            profiles.push({ file, program, date: new Date(`${day}T${hours}:${minutes}:${seconds}Z`) });
        }
    }
    return profiles.sort((a, b) => b.date.getTime() - a.date.getTime());
}

/**
 * @throws an error for the user if the file is not a profile that can be compared
 */
export async function readSummary(file: string): Promise<ProfileSummary> {
    let summary: ProfileSummary | undefined;
    try {
        summary = JSON.parse(await fs.readFile(file, 'utf8')).summary;
    } catch (error) {
        throw new Error(`Cannot read the profile '${file}': ${error.message}`, { cause: error });
    }
    if (!summary) {
        throw new Error(
            `'${file}' cannot be compared: it is not the first file of a capture, or an older version made it.`
        );
    }
    return summary;
}
