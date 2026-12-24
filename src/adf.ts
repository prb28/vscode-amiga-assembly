import { CancellationToken, Uri, workspace, FileType, EventEmitter } from "vscode";
import { ExecutorHelper } from "./execHelper";
import * as path from 'path';
import { VASMCompiler } from "./vasm";
import { FileProxy } from "./fsProxy";
import { ExtensionState } from "./extension";
import { substituteVariables } from "./configVariables";

/**
 * File written on the sectors of the disk, without file system
 */
export interface AdfRawFile {
    file: string;
    /** Position on the disk in bytes: the first track after the boot block is at 1024 */
    offset: number;
}

/**
 * Definition of the adf properties
 */
export interface AdfGeneratorProperties {
    /** Directory of the adftools executables. If not set, the adftools compiled to WebAssembly bundled with the extension are used */
    ADFToolsParentDir?: string;
    /** Directory of the files to copy: not needed with rawFiles */
    sourceRootDir?: string;
    outputADFFile: string;
    includes?: string;
    excludes?: string;
    adfCreateOptions: Array<string>;
    bootBlockSourceFile?: string;
    /** Files read by the boot block or the program without AmigaDOS (trackloader) */
    rawFiles?: Array<AdfRawFile>;
}

/**
 * Class to Generate an ADF file
 */
export class ADFTools {
    /** Size of the boot block, at the start of the disk */
    static readonly BOOT_BLOCK_SIZE = 1024;
    static readonly DEFAULT_BUILD_CONFIGURATION = <AdfGeneratorProperties>{
        sourceRootDir: "uae/dh0",
        outputADFFile: "./build/disk.adf",
        includes: "**/*",
        excludes: "**/.*",
        adfCreateOptions: [
            "--label=MYDISK"
        ]
    };

    /** Path to the adftools executable */
    private adfCreateFilePath = "";
    private adfCopyFilePath = "";
    private adfInstallFilePath = "";
    private adfMkDirFilePath = "";
    /** True if the tools compiled to WebAssembly are used */
    private useWasm = false;
    /** Executor to run the tools */
    private executor: ExecutorHelper;

    /**
     * Constructor
     * @param adfToolsRootPath Path to ADFTools, if not set the tools compiled to WebAssembly are used
     */
    public constructor(adfToolsRootPath?: string) {
        this.executor = new ExecutorHelper();
        this.setToolsRootPath(adfToolsRootPath);
    }

    /**
     * Sets the tools root path and generates the binaries paths
     * @param adfToolsRootPath Path to ADFTools (variables are substituted), if not set the tools compiled to WebAssembly are used
     */
    private setToolsRootPath(adfToolsRootPath?: string) {
        const state = ExtensionState.getCurrent();
        this.useWasm = !adfToolsRootPath?.trim();
        const toolPath = this.useWasm
            ? (tool: string) => path.join(state.getResourcesPath(), "wasm", `${tool}_wasm.js`)
            : (tool: string) => path.join(substituteVariables(adfToolsRootPath ?? "", true, { extensionState: state }), tool);
        this.adfCreateFilePath = toolPath('adfcreate');
        this.adfCopyFilePath = toolPath('adfcopy');
        this.adfInstallFilePath = toolPath('adfinst');
        this.adfMkDirFilePath = toolPath('adfmakedir');
    }

    /**
     * Create a bootable disk using the vscode configuration
     * @param conf Configuration
     * @param logEmitter Log emitter
     * @param compiler Compiler to compile to boot block code
     * @param cancellationToken Token to cancel the process
     */
    public async createBootableADFDisk(conf: AdfGeneratorProperties, logEmitter?: EventEmitter<string>, compiler?: VASMCompiler, cancellationToken?: CancellationToken): Promise<void> {
        const state = ExtensionState.getCurrent();
        this.setToolsRootPath(conf.ADFToolsParentDir);
        const filename = substituteVariables(conf.outputADFFile, true, { extensionState: state });
        let rootSourceDir = "";
        if (conf.sourceRootDir) {
            rootSourceDir = substituteVariables(conf.sourceRootDir, true, { extensionState: state });
        } else if (!conf.rawFiles?.length) {
            throw new Error("Please configure de sourceRootDir of the ADF file generator");
        }
        const includes = substituteVariables(conf.includes ?? "**/*", true, { extensionState: state });
        const excludes = substituteVariables(conf.excludes ?? "**/.*", true, { extensionState: state });
        const adfCreateOptions = conf.adfCreateOptions.map(a => substituteVariables(a, true, { extensionState: state }));
        let bootBlockSourceFileName;
        if (conf.bootBlockSourceFile) {
            bootBlockSourceFileName = substituteVariables(conf.bootBlockSourceFile, true, { extensionState: state });
        }
        await this.createBootableADFDiskFromDir(filename, rootSourceDir, includes, excludes, adfCreateOptions, bootBlockSourceFileName, logEmitter, compiler, cancellationToken);
        if (conf.rawFiles?.length) {
            const rawFiles = conf.rawFiles.map(({ file, offset }) => ({ file: substituteVariables(file, true, { extensionState: state }), offset }));
            await this.writeRawFiles(filename, rawFiles, logEmitter);
        }
    }

    /**
     * Writes files on the sectors of the disk, without file system: AmigaDOS does not see them,
     * and they replace what is at this position.
     * @param filename Filename of the adf disk file
     * @param rawFiles Files and their position
     * @param logEmitter Log emitter
     */
    public async writeRawFiles(filename: string, rawFiles: Array<AdfRawFile>, logEmitter?: EventEmitter<string>): Promise<void> {
        const diskFile = this.getFile(filename);
        const disk = Buffer.from(await diskFile.readFile());
        const written: Array<{ file: string, start: number, end: number }> = [];
        for (const { file, offset } of rawFiles) {
            if (!Number.isInteger(offset) || offset < ADFTools.BOOT_BLOCK_SIZE) {
                throw new Error(`Invalid offset '${offset}' of the raw file '${file}': the first position after the boot block is ${ADFTools.BOOT_BLOCK_SIZE}`);
            }
            const rawFile = this.getFile(file);
            if (!await rawFile.exists()) {
                throw new Error(`Raw file '${file}' not found`);
            }
            const data = Buffer.from(await rawFile.readFile());
            const end = offset + data.length;
            if (end > disk.length) {
                throw new Error(`The raw file '${file}' is too big: it ends at ${end} and the size of the disk is ${disk.length}`);
            }
            const other = written.find(w => offset < w.end && end > w.start);
            if (other) {
                throw new Error(`The raw files '${other.file}' and '${file}' overlap on the disk`);
            }
            logEmitter?.fire(`Writing ${file} at ${offset}, ${data.length} bytes\r\n`);
            data.copy(disk, offset);
            written.push({ file, start: offset, end });
        }
        await diskFile.writeFile(disk);
    }

    /**
     * File with an absolute path, or a path relative to the workspace as for the adftools
     */
    private getFile(filename: string): FileProxy {
        const root = this.getWorkspaceRootDir()?.fsPath;
        return new FileProxy(Uri.file(path.isAbsolute(filename) || !root ? filename : path.join(root, filename)));
    }

    /**
     * Create a bootable disk from path
     * @param filename Filename of the new adf disk file
     * @param rootSourceDir Directory root to copy in the created disk
     * @param includes Expression for the files to include
     * @param excludes Expression for the files to exclude
     * @param adfCreateOptions Option for the create command
     * @param bootBlockSourceFilename Filename of the boot block, if none the default boot block will be installed
     * @param compiler Compiler to compile to boot block code
     * @param cancellationToken Token to cancel the process
     */
    public async createBootableADFDiskFromDir(filename: string, rootSourceDir: string, includes: string, excludes: string, adfCreateOptions: Array<string>, bootBlockSourceFilename?: string, logEmitter?: EventEmitter<string>, compiler?: VASMCompiler, cancellationToken?: CancellationToken): Promise<void> {
        const workspaceRootDir = this.getWorkspaceRootDir();
        let bootBlockFilename: string | undefined = undefined;
        if (bootBlockSourceFilename && compiler) {
            // Build the source file
            // Find the source file in the workspace
            let sourceFullPath: Uri | null = null;
            const bUri = Uri.file(bootBlockSourceFilename);
            let pFile = new FileProxy(bUri);
            if (await pFile.exists()) {
                sourceFullPath = bUri;
            } else if (workspaceRootDir) {
                // file not exists
                sourceFullPath = Uri.file(path.join(workspaceRootDir.fsPath, bootBlockSourceFilename));
                pFile = new FileProxy(sourceFullPath);
                if (!await pFile.exists()) {
                    sourceFullPath = null;
                }
            }
            if (sourceFullPath) {
                // Call the build command
                logEmitter?.fire(`Compiling bootblock from source ${sourceFullPath}\r\n`);
                const vasmBuildProperties = { ...VASMCompiler.DEFAULT_BUILD_CONFIGURATION };
                vasmBuildProperties.args = ["-m68000", "-Fbin"];
                const results = await compiler.buildFile(vasmBuildProperties, sourceFullPath, true);
                const compileErrors = (results?.[1] ?? []).filter(r => r.severity === "error");
                if (compileErrors.length > 0) {
                    // Without this check the missing binary file is the only reported error
                    const messages = compileErrors.map(e => (e.line > 0) ? `line ${e.line}: ${e.msg}` : e.msg);
                    throw new Error(`Error compiling boot block '${bootBlockSourceFilename}': ${messages.join(", ")}`);
                }
                const bootBlockDataFilename = results?.[0];
                if (bootBlockDataFilename) {
                    // vasm writes the raw binary to the .o file,
                    // the boot block (1024 bytes with the checksum) is written to the .bb file
                    const parsedDataFilename = path.parse(bootBlockDataFilename);
                    bootBlockFilename = path.join(parsedDataFilename.dir, `${parsedDataFilename.name}.bb`);
                    const bootBlockDataFile = new FileProxy(Uri.file(bootBlockDataFilename));
                    // create the bootblock
                    try {
                        const bootBlockData = await bootBlockDataFile.readFile();
                        logEmitter?.fire(`Adding bootblock to ADF\r\n`);
                        await this.writeBootBlockFile(Buffer.from(bootBlockData), Uri.file(bootBlockFilename));
                    } catch (err) {
                        throw new Error(`Error writing boot block '${bootBlockSourceFilename}': ${err}`, { cause: err });
                    }
                }
            } else {
                throw new Error(`Boot source file '${bootBlockSourceFilename}' not found`);
            }
        }
        // Create a disk
        logEmitter?.fire(`Creating ADF file ${filename}\r\n`);
        await this.createADFDisk(filename, adfCreateOptions, cancellationToken);
        // Install the disk
        logEmitter?.fire(`Installing ADF file ${filename}\r\n`);
        await this.installADFDisk(filename, bootBlockFilename, cancellationToken);
        let files: Array<FileProxy>;
        if (rootSourceDir && rootSourceDir.length > 0) {
            let rootSourceDirUri: Uri;
            if (!path.isAbsolute(rootSourceDir) && workspace.workspaceFolders) {
                rootSourceDirUri = Uri.file(path.join(workspace.workspaceFolders[0].uri.fsPath, rootSourceDir));
            } else if (workspace.workspaceFolders) {
                const relativePath = path.relative(workspace.workspaceFolders[0].uri.fsPath, rootSourceDir);
                rootSourceDirUri = Uri.file(path.join(workspace.workspaceFolders[0].uri.fsPath, relativePath));
            } else {
                rootSourceDirUri = Uri.file(rootSourceDir);
            }
            const sourceRootFileProxy = new FileProxy(rootSourceDirUri, true);
            files = await sourceRootFileProxy.findFiles(includes, excludes);
            if (files.length > 0) {
                const createdDirs = new Array<string>();
                createdDirs.push("/");
                for (const file of files) {
                    const relativePath = path.relative(rootSourceDirUri.fsPath, file.getUri().fsPath);
                    const stat = await file.stat();
                    if (stat.type & FileType.Directory) {
                        // For each file copy to disk
                        await this.mkdirs(filename, relativePath, createdDirs, logEmitter, cancellationToken);
                    } else {
                        // For each file copy to disk
                        const fileParentDir = path.parse(file.getUri().path).dir;
                        let parentRelativePath = path.relative(rootSourceDirUri.path, fileParentDir);
                        if (parentRelativePath === "") {
                            parentRelativePath = "/";
                        } else {
                            await this.mkdirs(filename, parentRelativePath, createdDirs, logEmitter, cancellationToken);
                        }
                        logEmitter?.fire(`Copy file to ADF ${file.getUri().fsPath}\r\n`);
                        await this.copyToADFDisk(filename, file.getUri().fsPath, parentRelativePath, cancellationToken);
                    }
                }
            }
        }
    }

    /**
     * Create a new disk
     * @param filename Filename of the new adf disk file
     * @param dirPath Path of the directory to create
     * @param createdDirs already created dirs 
     * @param cancellationToken Token to cancel the process
     */
    public async mkdirs(filename: string, dirPath: string, createdDirs: Array<string>, logEmitter?: EventEmitter<string>, cancellationToken?: CancellationToken): Promise<void> {
        if (!(createdDirs.includes(dirPath))) {
            // split the path
            const normPath = dirPath.replace(/\\/g, '/');
            let concatPath = "";
            for (const pathElement of normPath.split('/')) {
                concatPath += pathElement;
                if (!(createdDirs.includes(concatPath))) {
                    logEmitter?.fire(`Creating ADF directory ${concatPath}\r\n`);
                    await this.mkdir(filename, concatPath, cancellationToken);
                    createdDirs.push(concatPath);
                }
            }
        }
    }

    /**
     * Create a new disk
     * @param filename Filename of the new adf disk file
     * @param dirPath Path of the directory to create
     * @param cancellationToken Token to cancel the process
     */
    public async mkdir(filename: string, dirPath: string, cancellationToken?: CancellationToken): Promise<void> {
        await this.executeADFCommand(this.adfMkDirFilePath, [filename, dirPath], cancellationToken);
    }

    /**
     * Create a new disk
     * @param filename Filename of the new adf disk file
     * @param adfCreateOptions Option for the create command
     * @param cancellationToken Token to cancel the process
     */
    public async createADFDisk(filename: string, adfCreateOptions: Array<string>, cancellationToken?: CancellationToken): Promise<void> {
        let args = new Array<string>();
        args = args.concat(adfCreateOptions);
        args.push(filename);
        await this.executeADFCommand(this.adfCreateFilePath, args, cancellationToken);
    }

    /**
     * Install a bootblock to the disk
     * @param filename Filename of the new adf disk file
     * @param bootBlockFilename Filename of the boot block, if none the default boot block will be installed
     * @param cancellationToken Token to cancel the process
     */
    public async installADFDisk(filename: string, bootBlockFilename?: string, cancellationToken?: CancellationToken): Promise<void> {
        if (bootBlockFilename) {
            await this.executeADFCommand(this.adfInstallFilePath, [`--install=${bootBlockFilename}`, filename], cancellationToken);
        } else {
            await this.executeADFCommand(this.adfInstallFilePath, ["-i", filename], cancellationToken);
        }
    }

    /**
     * Copy a file or a directory to the ADF disk
     * @param filename Filename of the new adf disk file
     * @param sourceFilename Filename of the new adf disk file
     * @param destinationDir Destination directory in the Adf disk
     * @param cancellationToken Token to cancel the process
     */
    public async copyToADFDisk(filename: string, sourceFilename: string, destinationDir: string, cancellationToken?: CancellationToken): Promise<void> {
        await this.executeADFCommand(this.adfCopyFilePath, [filename, sourceFilename, destinationDir], cancellationToken);
    }

    /**
     * Create a new disk
     * @param commandFilename Filename of the command to execute
     * @param args Arguments for the command
     * @param cancellationToken Token to cancel the process
     */
    private async executeADFCommand(commandFilename: string, args: Array<string>, cancellationToken?: CancellationToken): Promise<void> {
        const workspaceRootDir = this.getWorkspaceRootDir();
        let rootPath: string | null = null;
        if (workspaceRootDir) {
            rootPath = workspaceRootDir.fsPath;
        }
        const stdout = this.useWasm
            ? await this.executor.runWasmToolRetrieveOutput(commandFilename, args, rootPath)
            : await this.executor.runToolRetrieveStdout(args, rootPath, commandFilename, undefined, cancellationToken);
        if (stdout.indexOf("Done.") < 0) {
            throw new Error(stdout);
        }
    }

    /**
     * Setting the context to run the tests.
     * @param executor mocked executor
     */
    public setTestContext(executor: ExecutorHelper): void {
        this.executor = executor;
    }

    /**
     * Reads the workspace folder dir
     */
    private getWorkspaceRootDir(): Uri | null {
        return ExtensionState.getCurrent().getWorkspaceRootDir();
    }

    /**
     * Compute checksum of a bootblock
     * @param bootblock Complete bootblock
     */
    public calculateChecksum(bootblock: Buffer): number {
        let newSum = 0;
        for (let i = 0; i < 256; i++) { // The boot block must be 1024
            if (i !== 1) { // skip the checksum value ni the bootblock
                newSum += bootblock.readUInt32BE(i * 4); // Read unsigned int 32b in Big Endian
                if (newSum > 0xffffffff) { // Int32 overflow
                    newSum -= 0x100000000; // Simulating overflow
                    newSum++; // part of the checksum calculation
                }
            }
        }
        return ~newSum >>> 0;	/* not unsigned */
    }

    /**
     * Create a bootblock buffer from a boot block binary buffer
     * @param bootblockData Boot block binary data
     */
    public createBootBlock(bootblockData: Buffer): Buffer {
        const bootblock = Buffer.alloc(1024);
        bootblockData.copy(bootblock);
        const checksum = this.calculateChecksum(bootblock);
        bootblock.writeUInt32BE(checksum, 4);
        return bootblock;
    }

    /**
     * Write a bootblock file to integrate in adfinstall from a binary boot block buffer
     * @param bootblockData Boot block binary data
     */
    public async writeBootBlockFile(bootblockData: Buffer, filename: Uri): Promise<void> {
        const bootblock = this.createBootBlock(bootblockData);
        const fileProxy = new FileProxy(filename);
        await fileProxy.writeFile(bootblock);
    }

}
