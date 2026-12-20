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
        } finally {
            state.forceBuildDir(buildDir);
            if (workspaceRootDir) {
                state.setWorkspaceRootDir(workspaceRootDir);
            }
        }
    });
});
