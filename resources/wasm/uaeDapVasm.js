// The vasm run by the uae-dap adapter in its own process, to read the constants of the sources.
// Copied by webpack to dist/wasm/vasmm68k_mot, where the adapter looks for it, in place of the one of uae-dap
// (which cannot open the absolute paths of Windows).
const { run } = require('../../resources/wasm/vasmm68k_mot_wasm.js');

run(process.argv.slice(2)).then(({ exitCode, stdout, stderr }) => {
    process.stdout.write(Buffer.from(stdout, 'latin1'));
    process.stderr.write(Buffer.from(stderr, 'latin1'));
    process.exitCode = exitCode;
});
