import { expect } from 'chai';
import * as vscode from 'vscode';
import { ExtensionState } from '../extension';
import { ASMLine } from '../parser';
import { DisassembledMemoryDataProvider } from '../viewDisassembled';

describe('DISASSEMBLED MEMORY view', function () {
    before(async () => {
        const ext = vscode.extensions.getExtension('prb28.amiga-assembly');
        if (ext) {
            await ext.activate();
            ASMLine.init(await ExtensionState.getCurrent().getLanguage());
        }
    });

    it('shows the instructions, then nothing once cleared', async () => {
        const provider = new DisassembledMemoryDataProvider();
        let refreshes = 0;
        provider.onDidChangeTreeData(() => refreshes++);
        provider.setDisassembledMemory([
            { address: '0x00c00000', instruction: 'moveq     #$0, d0', instructionBytes: '70 00' },
            { address: '0x00c00002', instruction: 'rts', instructionBytes: '4e 75' },
        ]);
        const lines = await provider.getChildren();
        expect(lines.map((l) => String(l.label).split(':')[0])).to.deep.equal(['0x00c00000', '0x00c00002']);

        provider.clear();
        expect(await provider.getChildren()).to.deep.equal([]);
        expect(refreshes).to.equal(2);
    });
});
