// Writes THIRD_PARTY_NOTICES.md: the licenses of the code bundled by webpack in dist/ (shipped in the .vsix).
// The npm packages are those found in the source maps: run `npm run webpack` before.
// The code copied in src/profiler/viewer is listed by hand below.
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
    console.log(`${COPIED.length} copied projects, ${packages.size} packages`);
}
