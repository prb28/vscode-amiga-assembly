import { expect } from 'chai';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
    LaunchRequestArguments, prepareLaunchRequestArgs, TrimmedSourceConstantResolver
} from '../debugSession';

describe('UAE debug session launch arguments', () => {
    before(async () => {
        await vscode.extensions.getExtension('prb28.amiga-assembly')?.activate();
    });

    const launch = (extra = {}) =>
        prepareLaunchRequestArgs({ type: 'amiga-assembly', program: '/project/myprogram', ...extra } as LaunchRequestArguments);

    it('keeps the vasm options of the launch configuration', () => {
        expect(launch({ vasm: { binaryPath: '/my/vasm', args: ['-Iinc'] } }).vasm).to.deep.equal({ binaryPath: '/my/vasm', args: ['-Iinc'] });
        expect(launch({ vasm: { args: ['-Iinc'] } }).vasm).to.deep.equal({ args: ['-Iinc'] });
        expect(launch().vasm).to.be.undefined;
    });

    it('reads a constant from a source file given by its absolute path', async () => {
        const source = path.join(__dirname, '..', '..', 'resources', 'examples', 'vscode-amiga-wks-example', 'example_demo.s');
        const constants = await new TrimmedSourceConstantResolver(launch().vasm).getSourceConstants([source]);
        expect(constants).to.include({ STARS: 48, ROW_BYTES: 120 });
    });

    it('skips a source which cannot be assembled, and reads nothing when it is disabled', async () => {
        const source = path.join(__dirname, '..', '..', 'resources', 'examples', 'vscode-amiga-wks-example', 'example_demo.s');
        const constants = await new TrimmedSourceConstantResolver().getSourceConstants([source + '.missing', source]);
        expect(constants).to.include({ STARS: 48 });
        expect(await new TrimmedSourceConstantResolver({ parseSource: false }).getSourceConstants([source])).to.deep.equal({});
    });

    it('gives the vasm of the extension to the adapter run in its own process', () => {
        const root = path.join(__dirname, '..', '..');
        const output = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'uae-dap-')), 'constants');
        const source = path.join(root, 'resources', 'examples', 'vscode-amiga-wks-example', 'example_demo.s');
        try {
            cp.execFileSync(process.execPath, [path.join(root, 'dist', 'wasm', 'vasmm68k_mot'), '-Ftest', '-quiet', '-o', output, source],
                { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
            expect(fs.readFileSync(output, 'latin1')).to.match(/^STARS EXPR\(48=0x30\)/m);
        } finally {
            fs.rmSync(path.dirname(output), { recursive: true, force: true });
        }
    });
});
