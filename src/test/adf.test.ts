//
// For ADFTools class
//
import * as vscode from 'vscode';
import { expect } from 'chai';
import * as chai from 'chai';
import { ADFTools } from '../adf';
import * as chaiAsPromised from 'chai-as-promised';
import * as path from 'path';
import { ExecutorHelper, ICheckResult } from '../execHelper';
import { VASMCompiler } from '../vasm';
import { instance, when, anything, mock, capture, reset, verify } from '@johanblumenberg/ts-mockito';
import { ExtensionState } from '../extension';
import * as fs from 'fs';
import * as temp from './temp';
import { Uri } from 'vscode';

chai.use(chaiAsPromised);
describe("ADFTools test", function () {
    let mockedExecutor: ExecutorHelper;
    let executor: ExecutorHelper;
    before(async () => {
        // Automatically track and cleanup files at exit
        temp.track();
        // activate the extension
        const ext = vscode.extensions.getExtension('prb28.amiga-assembly');
        if (ext) {
            await ext.activate();
        }
    });
    beforeEach(function () {
        mockedExecutor = mock(ExecutorHelper);
        executor = instance(mockedExecutor);
    });
    afterEach(function () {
        reset(mockedExecutor);
    });
    it("Should create a bootable disk", async function () {
        const rootToolsDir = __dirname;
        const adfDiskName = "mydisk.adf";
        const adfRootDir = path.join(__dirname, "..", "..", "test_files", "debug", "fs-uae", "hd0");
        when(mockedExecutor.runToolRetrieveStdout(anything(), anything(), anything(), anything(), anything())).thenResolve("Done.\n");
        const adfTools = new ADFTools(rootToolsDir);
        adfTools.setTestContext(executor);
        await adfTools.createBootableADFDiskFromDir(adfDiskName, adfRootDir, "s/*", "**/.*", ["myopt", "myopt2"]);
        let i = 0;
        let [args, , commandFilename, ,] = capture(mockedExecutor.runToolRetrieveStdout).byCallIndex(i++);
        expect(commandFilename).to.be.equal(path.join(rootToolsDir, "adfcreate"));
        expect(args.length).to.be.equal(3);
        expect(args[0]).to.be.equal("myopt");
        expect(args[1]).to.be.equal("myopt2");
        expect(args[2]).to.be.equal(adfDiskName);
        [args, , commandFilename, ,] = capture(mockedExecutor.runToolRetrieveStdout).byCallIndex(i++);
        expect(commandFilename).to.be.equal(path.join(rootToolsDir, "adfinst"));
        expect(args[0]).to.be.equal("-i");
        expect(args[1]).to.be.equal(adfDiskName);
        [args, , commandFilename, ,] = capture(mockedExecutor.runToolRetrieveStdout).byCallIndex(i++);
        expect(commandFilename).to.be.equal(path.join(rootToolsDir, "adfmakedir"));
        expect(args[0]).to.be.equal(adfDiskName);
        // tslint:disable-next-line:no-unused-expression
        expect(args[1]).to.be.equal("s");
        [args, , commandFilename, ,] = capture(mockedExecutor.runToolRetrieveStdout).byCallIndex(i);
        expect(commandFilename).to.be.equal(path.join(rootToolsDir, "adfcopy"));
        expect(args[0]).to.be.equal(adfDiskName);
         
        expect(args[1].indexOf("Startup") >= 0).to.be.true;
        expect(args[2]).to.be.equal("s");
    });
    it("Should use the adftools compiled to WebAssembly when no directory is set", async function () {
        const adfDiskName = "mydisk.adf";
        const adfRootDir = path.join(__dirname, "..", "..", "test_files", "debug", "fs-uae", "hd0");
        when(mockedExecutor.runWasmToolRetrieveOutput(anything(), anything(), anything())).thenResolve("Done.\n");
        for (const adfTools of [new ADFTools(), new ADFTools(""), new ADFTools(ADFTools.DEFAULT_BUILD_CONFIGURATION.ADFToolsParentDir)]) {
            adfTools.setTestContext(executor);
            await adfTools.createBootableADFDiskFromDir(adfDiskName, adfRootDir, "s/*", "**/.*", ["myopt"]);
        }
        verify(mockedExecutor.runToolRetrieveStdout(anything(), anything(), anything(), anything(), anything())).never();
        const wasmDir = path.join(ExtensionState.getCurrent().getResourcesPath(), "wasm");
        const tools = [0, 1, 2, 3].map((i) => capture(mockedExecutor.runWasmToolRetrieveOutput).byCallIndex(i)[0]);
        expect(tools).to.be.eql(["adfcreate", "adfinst", "adfmakedir", "adfcopy"].map((t) => path.join(wasmDir, `${t}_wasm.js`)));
        for (const tool of tools) {
            expect(fs.existsSync(tool)).to.be.true;
            expect(fs.existsSync(tool.replace(/\.js$/, ".wasm"))).to.be.true;
        }
        const [, args] = capture(mockedExecutor.runWasmToolRetrieveOutput).byCallIndex(3);
        expect(args[0]).to.be.equal(adfDiskName);
        expect(args[2]).to.be.equal("s");
    });
    it("Should create a bootable disk with the adftools compiled to WebAssembly", async function () {
        const adfRootDir = path.join(__dirname, "..", "..", "test_files", "debug", "fs-uae", "hd0");
        const tempDir = temp.mkdirSync("adf wasm & (x)");
        const adfDiskName = path.join(tempDir, "my disk.adf");
        await new ADFTools().createBootableADFDiskFromDir(adfDiskName, adfRootDir, "s/*", "**/.*", ["--label=MYDISK"]);
        const disk = fs.readFileSync(adfDiskName);
        expect(disk.length).to.be.equal(901120);
        expect(disk.toString("latin1", 0, 3)).to.be.equal("DOS");
        expect(disk.includes(Buffer.from("MYDISK"))).to.be.true;
        expect(disk.includes(Buffer.from("Startup-Sequence"))).to.be.true;
        expect(disk.includes(fs.readFileSync(path.join(adfRootDir, "s", "Startup-Sequence")))).to.be.true;
        fs.rmSync(tempDir, { recursive: true, force: true });
    });
    it("Should write raw files on the sectors of the disk", async function () {
        const tempDir = temp.mkdirSync("adf-raw");
        const conf = (...rawFiles: { file: string, offset: number }[]) =>
            ({ outputADFFile: path.join(tempDir, "raw.adf"), adfCreateOptions: ["--label=RAW"], rawFiles });
        const first = path.join(tempDir, "first.bin");
        const second = path.join(tempDir, "second.bin");
        fs.writeFileSync(first, Buffer.alloc(600, 0x11));
        fs.writeFileSync(second, Buffer.alloc(100, 0x22));
        const adfTools = new ADFTools();
        await adfTools.createBootableADFDisk(conf({ file: first, offset: 1024 }, { file: second, offset: 901020 }));
        const disk = fs.readFileSync(path.join(tempDir, "raw.adf"));
        expect(disk.length).to.be.equal(901120);
        expect(disk.toString("latin1", 0, 3)).to.be.equal("DOS");
        expect(disk.subarray(1024, 1624).equals(fs.readFileSync(first))).to.be.true;
        expect(disk[1624]).to.be.equal(0);
        expect(disk.subarray(901020).equals(fs.readFileSync(second))).to.be.true;
        for (const [files, message] of <[{ file: string, offset: number }[], string][]>[
            [[{ file: first, offset: 512 }], "Invalid offset"],
            [[{ file: first, offset: 901000 }], "too big"],
            [[{ file: first + "x", offset: 1024 }], "not found"],
            [[{ file: first, offset: 1024 }, { file: second, offset: 1600 }], "overlap"]
        ]) {
            await expect(adfTools.createBootableADFDisk(conf(...files))).to.be.rejectedWith(message);
        }
        await expect(adfTools.createBootableADFDisk(conf())).to.be.rejectedWith("sourceRootDir");
        fs.rmSync(tempDir, { recursive: true, force: true });
    });
    it("Should fail when a tool compiled to WebAssembly fails", async function () {
        const tempDir = temp.mkdirSync("adf-wasm-error");
        // the parent directory of the disk does not exist
        const adfDiskName = path.join(tempDir, "missing", "disk.adf");
        await expect(new ADFTools().createBootableADFDiskFromDir(adfDiskName, "", "", "", ["--label=MYDISK"])).to.be.rejected;
        fs.rmSync(tempDir, { recursive: true, force: true });
    });
    it("Should catch an error", async function () {
        const rootToolsDir = "rootDir";
        const adfDiskName = "mydisk.adf";
        const adfRootDir = path.join(__dirname, "..", "..", "test_files", "debug", "fs-uae", "hd0");
        when(mockedExecutor.runToolRetrieveStdout(anything(), anything(), anything(), anything(), anything())).thenResolve("Not good\n");
        const adfTools = new ADFTools(rootToolsDir);
        adfTools.setTestContext(executor);
        // tslint:disable-next-line:no-unused-expression
        return expect(adfTools.createBootableADFDiskFromDir(adfDiskName, adfRootDir, "**/genc*", "**/.*", ["opts"])).to.be.rejected;
    });
    context("Boot Block", function () {
        let referenceBootBlock: Buffer;
        let binaryBootBlockData: Buffer;
        let adfTools: ADFTools;
        before(function () {
            // Automatically track and cleanup files at exit
            temp.track();
            const rootToolsDir = "rootDir";
            adfTools = new ADFTools(rootToolsDir);
            const bootBlockFileName = path.join(__dirname, "..", "..", "test_files", "bootblock", "OS13.bb");
            let fileSizeInBytes = fs.statSync(bootBlockFileName).size;
            referenceBootBlock = Buffer.alloc(fileSizeInBytes);
            let fd = fs.openSync(bootBlockFileName, 'r');
            fs.readSync(fd, referenceBootBlock, 0, fileSizeInBytes, 0);
            fs.closeSync(fd);
            const croppedBootBlockFileName = path.join(__dirname, "..", "..", "test_files", "bootblock", "OS13Crop.bb");
            fileSizeInBytes = fs.statSync(croppedBootBlockFileName).size;
            binaryBootBlockData = Buffer.alloc(fileSizeInBytes);
            fd = fs.openSync(croppedBootBlockFileName, 'r');
            fs.readSync(fd, binaryBootBlockData, 0, fileSizeInBytes, 0);
            fs.closeSync(fd);
        });
        it("Should compute a bootblock checksum", async function () {
            expect(adfTools.calculateChecksum(referenceBootBlock)).to.be.equal(0xC0200F19);
        });
        it("Should create a bootblock from a binary file", async function () {
            expect(adfTools.createBootBlock(binaryBootBlockData)).to.be.eql(referenceBootBlock);
        });
        it("Should write a bootblock file from a binary file", async function () {
            const tempDir = temp.mkdirSync("build-test");
            const outputFile = path.join(tempDir, "boot.bb");
            await adfTools.writeBootBlockFile(binaryBootBlockData, Uri.file(outputFile));
            // Read the file to check
            const fileSizeInBytes = fs.statSync(outputFile).size;
            const fileContents = Buffer.alloc(fileSizeInBytes);
            const fd = fs.openSync(outputFile, 'r');
            fs.readSync(fd, fileContents, 0, fileSizeInBytes, 0);
            fs.closeSync(fd);
            expect(fileContents).to.be.eql(referenceBootBlock);
            fs.unlinkSync(outputFile);
            fs.rmSync(tempDir, { recursive: true });
        });
        context("Custom boot block source (issue #328)", function () {
            const bootBlockSourceFile = path.join(__dirname, "..", "..", "test_files", "sources", "tutorial.s");
            const adfDiskName = "mydisk.adf";
            let tempDir: string;
            let objFile: string;
            let bbFile: string;
            beforeEach(function () {
                tempDir = temp.mkdirSync("bootblock-test");
                objFile = path.join(tempDir, "boot.o");
                bbFile = path.join(tempDir, "boot.bb");
                when(mockedExecutor.runToolRetrieveStdout(anything(), anything(), anything(), anything(), anything())).thenResolve("Done.\n");
                adfTools.setTestContext(executor);
            });
            afterEach(function () {
                fs.rmSync(tempDir, { recursive: true, force: true });
            });
            it("Should create the boot block file from the compiled binary", async function () {
                // The compiler generates the raw binary in the .o file
                fs.writeFileSync(objFile, binaryBootBlockData);
                const compiler = <VASMCompiler><unknown>{
                    buildFile: async () => [objFile, new Array<ICheckResult>()]
                };
                await adfTools.createBootableADFDiskFromDir(adfDiskName, "", "", "", ["opts"], bootBlockSourceFile, undefined, compiler);
                // The boot block file is created from the binary
                expect(fs.readFileSync(bbFile)).to.be.eql(referenceBootBlock);
                // The binary is not modified
                expect(fs.readFileSync(objFile)).to.be.eql(binaryBootBlockData);
                // The boot block is installed
                const [args, , commandFilename, ,] = capture(mockedExecutor.runToolRetrieveStdout).byCallIndex(1);
                expect(path.basename(commandFilename)).to.be.equal("adfinst");
                expect(args).to.be.eql([`--install=${bbFile}`, adfDiskName]);
            });
            it("Should report the compile errors of the boot block source", async function () {
                const error = new ICheckResult();
                error.line = 12;
                error.msg = "unknown mnemonic <foo>";
                const compiler = <VASMCompiler><unknown>{
                    buildFile: async () => [objFile, [error]]
                };
                await expect(adfTools.createBootableADFDiskFromDir(adfDiskName, "", "", "", ["opts"], bootBlockSourceFile, undefined, compiler))
                    .to.be.rejectedWith("line 12: unknown mnemonic <foo>");
                expect(fs.existsSync(bbFile)).to.be.false;
            });
        });
    });
});