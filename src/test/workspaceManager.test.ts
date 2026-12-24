import { expect } from 'chai';
import * as chai from 'chai';
import { EventEmitter, Uri, extensions } from 'vscode';
import * as temp from './temp';
import * as path from 'path';
import * as chaiAsPromised from 'chai-as-promised';
import { FileProxy } from "../fsProxy";
import { WorkspaceManager } from '../workspaceManager';
import { ExtensionState } from '../extension';
import { VASMCompiler } from '../vasm';
import { VLINKLinker } from '../vlink';
import { ADFTools } from '../adf';
import { parse } from 'jsonc-parser';
import { parseHunksFromFile } from 'uae-dap/out/src/amigaHunkParser';
import * as fs from 'fs';
chai.use(chaiAsPromised);

describe("WorkspaceManager test", function () {
    before(async function () {
        // Automatically track and cleanup files at exit
        temp.track();
        // activate the extension
        const ext = extensions.getExtension('prb28.amiga-assembly');
        if (ext) {
            await ext.activate();
        }
    });
    it("Should copy the project to a folder", async function () {
        // create a temp dir
        const tempDir = temp.mkdirSync("exampleProject");
        const workspaceManager = new WorkspaceManager();
        const context = ExtensionState.getCurrent().getExtensionContext();
        if (context) {
            await workspaceManager.createExampleWorkspace(context, "1.2.0", Uri.file(tempDir));
            const expFile = new FileProxy(Uri.file(path.join(tempDir, "gencop.s")));
            // tslint:disable-next-line: no-unused-expression
            expect(await expFile.exists()).to.be.true;
        } else {
            expect.fail("Context not defined");
        }
    });
    it("Should build the example workspace: the menu and all its examples", async function () {
        this.timeout(30000);
        const state = ExtensionState.getCurrent();
        const context = state.getExtensionContext();
        if (!context) {
            expect.fail("Context not defined");
        }
        const tempDir = temp.mkdirSync("exampleProjectBuild");
        const buildDir = state.getBuildDir();
        const workspaceRootDir = state.getWorkspaceRootDir();
        try {
            await new WorkspaceManager().createExampleWorkspace(context, "1.2.0", Uri.file(tempDir));
            state.forceBuildDir(new FileProxy(Uri.file(path.join(tempDir, "build"))));
            state.setWorkspaceRootDir(Uri.file(tempDir));
            const program = path.join(tempDir, "uae", "dh0", "menu-test");
            const output = new EventEmitter<string>();
            let text = '';
            output.event((line) => text += line);
            await state.getCompiler().buildWorkspace(output, { ...VASMCompiler.DEFAULT_BUILD_CONFIGURATION },
                { ...VLINKLinker.DEFAULT_BUILD_CONFIGURATION, exefilename: path.join("..", "uae", "dh0", "menu-test") });
            expect(await new FileProxy(Uri.file(program)).exists()).to.equal(true);
            expect(text).not.to.match(/warning|error/i);
            // The floppy of the trackloader example, with the settings of its tasks
            text = '';
            const read = (name: string) => fs.readFileSync(path.join(tempDir, name));
            const { tasks } = parse(read(path.join(".vscode", "tasks.json")).toString());
            const task = (label: string) => tasks.find((t: { label: string }) => t.label === label);
            const createAdf = task("trackloader: create ADF");
            for (const label of createAdf.dependsOn) {
                const { vasm, vlink } = task(label);
                await state.getCompiler().buildWorkspace(output, vasm, vlink);
            }
            await new ADFTools().createBootableADFDisk(createAdf.adfgenerator, output, state.getCompiler());
            expect(text).not.to.match(/warning|error/i);
            const disk = read(path.join("build", "trackloader.adf"));
            const code = read(path.join("build", "gencop.bin"));
            expect(disk.subarray(0, 1024).equals(read(path.join("build", "bootblock.bb")))).to.equal(true);
            expect(disk.subarray(1024, 1024 + code.length).equals(code)).to.equal(true);
            // Size read by the boot block
            const sectors = /^LOAD_SIZE\s*=\s*(\d+)\*512/m.exec(read(path.join("trackloader", "bootblock.s")).toString())?.[1];
            expect(code.length).to.be.lessThan(Number(sectors) * 512);
            // The debugger has one address: the executable must have a single hunk
            const hunks = await parseHunksFromFile(path.join(tempDir, "build", "gencop"));
            expect(hunks.length).to.equal(1);
            expect(hunks[0].allocSize).to.equal(code.length);
        } finally {
            state.forceBuildDir(buildDir);
            if (workspaceRootDir) {
                state.setWorkspaceRootDir(workspaceRootDir);
            }
        }
    });
});
