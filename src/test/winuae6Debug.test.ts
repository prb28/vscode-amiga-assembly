import { expect } from 'chai';
import * as vscode from 'vscode';
import { CopperlineDebugAdapterTrackerFactory } from '../copperlineDebug';
import { AmigaAssemblyConfigurationProvider, InlineDebugAdapterFactory } from '../extension';
import { WinUae6ConfigurationProvider } from '../winuae6Debug';

describe('WinUAE 6.1 debug configuration', () => {
    const config = (extra = {}): vscode.DebugConfiguration => ({
        type: 'amiga-assembly', request: 'launch', name: 'WinUAE 6.1',
        emulatorType: 'winuae6', program: '/project/myprogram', emulatorBin: '/tools/winuae', ...extra
    });
    const resolve = (extra = {}) => new WinUae6ConfigurationProvider().resolveDebugConfigurationWithSubstitutedVariables(undefined, config(extra));
    const session = (emulatorType?: string) => ({ type: 'amiga-assembly', configuration: config({ emulatorType }) } as unknown as vscode.DebugSession);

    for (const emulatorType of [undefined, 'fs-uae', 'winuae']) {
        it(`leaves ${emulatorType ?? 'default UAE'} configurations untouched`, () => {
            const original = config({ emulatorType });
            expect(new AmigaAssemblyConfigurationProvider().resolveDebugConfigurationWithSubstitutedVariables(undefined, original)).to.equal(original);
        });
    }

    it('prepares the arguments of the external adapter without losing VS Code fields or mutating the input', () => {
        const original = config({ preLaunchTask: 'build', debugServer: 4711, emulatorArgs: ['-s', 'warp=true'] });
        const resolved = new AmigaAssemblyConfigurationProvider().resolveDebugConfigurationWithSubstitutedVariables(undefined, original) as vscode.DebugConfiguration;
        expect(resolved).to.include({ type: 'amiga-assembly', request: 'launch', emulatorType: 'winuae6', preLaunchTask: 'build', debugServer: 4711 });
        expect(resolved.emulatorArgs).to.deep.equal(['-s', 'warp=true']);
        expect(resolved.memoryFormats).to.have.keys('watch', 'hover');
        expect(original).not.to.have.property('memoryFormats');
    });

    it('needs a program, and the path of WinUAE to launch it', () => {
        expect(() => resolve({ program: ' ' })).to.throw('needs a program');
        expect(resolve({ program: undefined, floppy: 'disk.adf' })).to.include({ floppy: 'disk.adf' });
        expect(() => resolve({ emulatorBin: undefined })).to.throw("'emulatorBin'");
        expect(() => resolve({ request: 'attach', emulatorBin: undefined })).not.to.throw();
    });

    it('runs the adapter in its own process, with the runtime of VS Code', () => {
        const adapter = new InlineDebugAdapterFactory().createDebugAdapterDescriptor(session('winuae6')) as vscode.DebugAdapterExecutable;
        expect(adapter).to.be.instanceOf(vscode.DebugAdapterExecutable);
        expect(adapter.command).to.equal(process.execPath);
        expect(adapter.args[0]).to.match(/uaeDapAdapter\.js$/);
        expect(adapter.options?.env).to.deep.equal({ ELECTRON_RUN_AS_NODE: '1' });
        expect(new InlineDebugAdapterFactory().createDebugAdapterDescriptor(session('winuae'))).to.be.instanceOf(vscode.DebugAdapterInlineImplementation);
    });

    it('fills the DISASSEMBLED MEMORY view', () => {
        const factory = new CopperlineDebugAdapterTrackerFactory();
        expect(factory.createDebugAdapterTracker(session('winuae6'))).not.to.equal(undefined);
        expect(factory.createDebugAdapterTracker(session('winuae'))).to.equal(undefined);
    });

    it('fills the DISASSEMBLED MEMORY view of the sessions with a debugServer', () => {
        const factory = new CopperlineDebugAdapterTrackerFactory();
        const withServer = { type: 'amiga-assembly', configuration: config({ emulatorType: 'winuae', debugServer: 4711 }) } as unknown as vscode.DebugSession;
        expect(factory.createDebugAdapterTracker(withServer)).not.to.equal(undefined);
    });
});
