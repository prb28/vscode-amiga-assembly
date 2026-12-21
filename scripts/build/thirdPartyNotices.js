// Writes THIRD_PARTY_NOTICES.md: the licenses of the code bundled by webpack in dist/ (shipped in the .vsix).
// The npm packages are those found in the source maps: run `npm run webpack` before.
// The tools of resources/wasm and the code copied in src/profiler/viewer are listed by hand below.
// Usage: node scripts/build/thirdPartyNotices.js [--check]   (--check: fails if the file is not up to date)
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const OUTPUT = path.join(ROOT, 'THIRD_PARTY_NOTICES.md');
const BUNDLES = ['extension', 'uaeDapAdapter', 'profilerViewer'];

const mit = (copyright) => `MIT License

${copyright}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

const GPL = 'GPL-3.0: see the LICENSE file of this extension.';

/** Tools compiled to WebAssembly in resources/wasm */
const TOOLS = [
    {
        name: 'vasm',
        version: '2.0g',
        url: 'http://www.compilers.de/vasm.html',
        note:
            'Assembler by Dr. Volker Barthelmann, from the source snapshot of this page, compiled to WebAssembly ' +
            '(`resources/wasm/vasmm68k_mot_wasm.js` and `.wasm`). The M68k backend, the Motorola syntax module and the ' +
            'hunk output module are copyright 2002-2026 Frank Wille. License, from the documentation of vasm:',
        text: `vasm is copyright in 2002-2026 by Volker Barthelmann.

This archive may be redistributed without modifications and used
for non-commercial purposes.

An exception for commercial usage is granted, provided that the target
CPU is M68k and the target OS is AmigaOS. Resulting binaries may be
distributed commercially without further licensing.

In all other cases you need my written consent.

Certain modules may fall under additional copyrights.`,
    },
    {
        name: 'vlink',
        version: '0.18b',
        url: 'http://sun.hasenbraten.de/vlink/',
        note:
            'Linker by Frank Wille, compiled to WebAssembly (`resources/wasm/vlink_wasm.js` and `.wasm`). ' +
            'License, from the documentation of vlink:',
        text: `vlink is copyright 1995-2026 by Frank Wille.

This archive may be redistributed without modifications and used
for non-commercial purposes.

An exception for commercial usage is granted, provided that the
target OS is AmigaOS/68k. Resulting binaries may be distributed
commercially without further licensing.

In all other cases you need my written consent.`,
    },
    {
        name: 'vbcc',
        version: '0.9i pre',
        url: 'http://www.compilers.de/vbcc.html',
        note:
            'C compiler by Dr. Volker Barthelmann, compiled to WebAssembly (`vbccm68k_wasm`, `vbccm68ks_wasm` and ' +
            '`vc_wasm`, `.js` and `.wasm`, in `resources/wasm`). It contains the preprocessor ucpp by Thomas Pornin. ' +
            'Licenses, from the documentation of vbcc:',
        text: `vbcc is copyright in 1995-2025 by Volker Barthelmann.

This archive may be redistributed without modifications and used
for non-commercial purposes.

An exception for commercial usage is granted, provided that the target
CPU is M68k and the target OS is AmigaOS. Resulting binaries may be
distributed commercially without further licensing.

An exception for commercial usage is granted, provided that the target
CPU is 6502 with MEGA65 extensions and the target HW is MEGA65.
Resulting binaries may be
distributed commercially without further licensing.

In all other cases you need my written consent.

This copyright applies to vc, vbcc, vsc and vcpr.

This archive may contain other tools (e.g. assemblers or linkers)
which do not fall under this license. Please consult the corresponding
documentation of these tools.

vbcc contains the preprocessor ucpp by Thomas Pornin. Included is the
copyright notice of ucpp (note that this license does not apply to vbcc
or any other part of this distribution):

/*
 * (c) Thomas Pornin 1999, 2000
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 4. The name of the authors may not be used to endorse or promote
 *    products derived from this software without specific prior written
 *    permission.
 *
 * THIS SOFTWARE IS PROVIDED \`\`AS IS'' AND WITHOUT ANY EXPRESS OR
 * IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
 * ARE DISCLAIMED. IN NO EVENT SHALL THE AUTHORS OR CONTRIBUTORS BE
 * LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT
 * OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR
 * BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
 * WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE
 * OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE,
 * EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 *
 */`,
    },
];

/** Code copied in src/profiler/viewer */
const COPIED = [
    {
        name: 'vscode-amiga-debug',
        url: 'https://github.com/BartmanAbyss/vscode-amiga-debug',
        note: 'Profile viewer, by Bartman/Abyss, modified.',
        text: GPL,
    },
    {
        name: 'GNU binutils',
        url: 'https://www.gnu.org/software/binutils/',
        note: '68000 disassembler of the profile viewer, ported from `m68k.h` and `m68k-opc.c`.',
        text: `Copyright (C) 1989-2021 Free Software Foundation, Inc.\n\n${GPL}`,
    },
    {
        name: 'vscode-js-profile-visualizer',
        url: 'https://github.com/microsoft/vscode-js-profile-visualizer',
        note: 'Parts of the profile viewer.',
        text: mit('Copyright (c) Microsoft Corporation.'),
    },
    {
        name: 'react-dropdown',
        url: 'https://github.com/fraserxu/react-dropdown',
        note: 'Dropdown of the profile viewer.',
        text: mit('Copyright (c) 2014 xvfeng'),
    },
    {
        name: 'classnames',
        url: 'https://github.com/JedWatson/classnames',
        note: 'Used in the dropdown of the profile viewer.',
        text: mit('Copyright (c) 2017 Jed Watson'),
    },
    {
        name: 'preact-virtual-list',
        url: 'https://github.com/developit/preact-virtual-list',
        note: 'Modified copy in the profile viewer.',
        text: mit('Copyright (c) 2016 Jason Miller'),
    },
    {
        name: 'Node.js',
        url: 'https://github.com/nodejs/node',
        note: '`path.resolve` of the profile viewer.',
        text: mit('Copyright Joyent, Inc. and other Node contributors.'),
    },
    {
        name: 'M68000 Family Programmer\'s Reference Manual',
        url: 'https://www.nxp.com/',
        note: 'Documentation of the instructions.',
        text: 'Copyright 1992 by Motorola Inc./NXP. Adapted with permission.',
    },
];

/** Directories of the npm packages in the bundles */
function bundledPackages() {
    const directories = new Set();
    for (const bundle of BUNDLES) {
        const { sources } = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist', `${bundle}.js.map`), 'utf8'));
        for (const source of sources) {
            const match = /node_modules\/(?:.*\/node_modules\/)?(?:@[^/]+\/)?[^/]+/.exec(source);
            if (match) {
                directories.add(match[0]);
            }
        }
    }
    return [...directories];
}

function describePackage(directory) {
    const absolute = path.join(ROOT, directory);
    const { name, version, license, author } = JSON.parse(
        fs.readFileSync(path.join(absolute, 'package.json'), 'utf8')
    );
    const texts = fs
        .readdirSync(absolute)
        .filter((file) => /^(licen[sc]e|copying|notice|copyrightnotice|thirdpartynotices)/i.test(file))
        .sort((a, b) => a.localeCompare(b, 'en'))
        .map((file) => fs.readFileSync(path.join(absolute, file), 'utf8').replace(/\r\n?/g, '\n').trim());
    const url = `https://www.npmjs.com/package/${name}`;
    const holder = (typeof author === 'string' ? author : author?.name) ?? name;
    let text = [...new Set(texts)].join('\n\n');
    if (/GNU General Public License/i.test(license)) {
        text = GPL;
    } else if (!text && license === 'MIT') {
        text = mit(`Copyright (c) ${holder}`);
    } else if (!text) {
        throw new Error(`No license found for ${name}`);
    }
    return { name, version, url: name === 'uae-dap' ? 'https://github.com/prb28/uae-dap' : url, text };
}

const section = ({ name, version, url, note, text }) =>
    [`## ${name}${version ? ` ${version}` : ''}`, url, note, '````text\n' + text + '\n````'].filter(Boolean).join('\n\n');

const packages = new Map(bundledPackages().map(describePackage).map((p) => [`${p.name} ${p.version}`, p]));
const content =
    [
        '# Third party notices',
        'Amiga Assembly contains code of the projects below. File generated by `scripts/build/thirdPartyNotices.js`.',
        ...TOOLS.map(section),
        ...COPIED.map(section),
        ...[...packages.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')).map(section),
    ].join('\n\n') + '\n';

if (process.argv.includes('--check')) {
    if (!fs.existsSync(OUTPUT) || fs.readFileSync(OUTPUT, 'utf8').replace(/\r\n/g, '\n') !== content) {
        console.error('THIRD_PARTY_NOTICES.md is not up to date: run node scripts/build/thirdPartyNotices.js');
        process.exit(1);
    }
} else {
    fs.writeFileSync(OUTPUT, content);
    console.log(`${TOOLS.length} tools, ${COPIED.length} copied projects, ${packages.size} packages`);
}
