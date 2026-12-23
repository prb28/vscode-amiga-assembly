/* global acquireVsCodeApi, document, window */
// View "Amiga machine": choice of the Amiga a program runs on. The extension sends the models and the current
// machine ("init"), and receives the machine to write ("apply").
(function () {
    'use strict';

    const vscode = acquireVsCodeApi();
    const $ = (id) => document.getElementById(id);
    const KB = (size) => (size.endsWith('M') ? parseFloat(size) * 1024 : parseFloat(size));
    const size = (s) => (s === '0' ? 'none' : s.endsWith('M') ? `${s.slice(0, -1)} MB` : `${s.slice(0, -1)} KB`);
    const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

    const EMULATORS = {
        winuae: 'WinUAE (bundled)',
        'fs-uae': 'FS-UAE (bundled)',
        winuae6: 'WinUAE 6.1',
        copperline: 'Copperline'
    };

    /** Data from the extension */
    let data;
    /** Machine being chosen, with all its properties, and the choices that are not part of it */
    let machine;
    let useKickstart = false;
    let setBuildCpu = true;
    /** Launch configurations to change: checked or not, by name */
    let targets = {};
    /** Something was changed since the last save */
    let dirty = false;

    function standardOf(model) {
        return { model, ...data.models[model].standard };
    }

    /** CPU and FPU options of vasm, as the extension writes them */
    function vasmOptions(m) {
        return m.fpu && m.cpu < '68040' ? `-m${m.cpu} -m68882` : `-m${m.cpu}`;
    }

    function chipRamsOf(m) {
        const info = data.models[m.model];
        return m.chipset === 'OCS' ? info.chipRams.filter((c) => KB(c) <= 512) : info.chipRams;
    }

    /** Keeps the machine possible after a change */
    function fix() {
        const info = data.models[machine.model];
        if (!info.cpus.includes(machine.cpu)) {
            machine.cpu = info.standard.cpu;
        }
        if (machine.cpu < '68020') {
            machine.fpu = false;
        }
        if (!info.chipsets.includes(machine.chipset)) {
            machine.chipset = info.standard.chipset;
        }
        const chipRams = chipRamsOf(machine);
        if (!chipRams.includes(machine.chipRam)) {
            machine.chipRam = chipRams.includes(info.standard.chipRam) ? info.standard.chipRam : chipRams[chipRams.length - 1];
        }
        if (!info.slowRam) {
            machine.slowRam = '0';
        }
    }

    function renderModels() {
        const list = $('models');
        list.innerHTML = '';
        for (const [model, info] of Object.entries(data.models)) {
            const s = info.standard;
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'model';
            card.setAttribute('role', 'radio');
            card.dataset.model = model;
            card.title = info.description;
            card.innerHTML =
                `<span class="check" aria-hidden="true"></span>` +
                `<span class="picture">${window.amigaPicture(model)}</span>` +
                `<span class="name">${escape(info.name)}</span>` +
                `<span class="year">${info.year}</span>` +
                `<span class="specs">${s.cpu}, ${s.chipset}, ${size(s.chipRam)} chip</span>`;
            card.addEventListener('click', () => {
                if (machine.model !== model) {
                    dirty = true;
                    machine = { ...standardOf(model), video: machine.video, kickstart: machine.kickstart };
                    useKickstart = false;
                    render();
                }
            });
            list.appendChild(card);
        }
    }

    /** A checkbox with its label, and an optional select of the sizes or CPUs */
    function option({ id, checked, disabled, label, hint, choices, value, onCheck, onChoice }) {
        const row = document.createElement('div');
        row.className = 'option' + (disabled ? ' disabled' : '');
        const select = choices && choices.length > 1
            ? `<select id="${id}-choice" ${!checked || disabled ? 'disabled' : ''}>` +
              choices.map(([v, text]) => `<option value="${escape(v)}" ${v === value ? 'selected' : ''}>${escape(text)}</option>`).join('') +
              '</select>'
            : '';
        row.innerHTML =
            `<label><input type="checkbox" id="${id}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}/>` +
            `<span>${label}</span></label>${select}` +
            (hint ? `<div class="hint">${hint}</div>` : '');
        row.querySelector('input').addEventListener('change', (e) => {
            onCheck(e.target.checked);
            dirty = true;
            fix();
            render();
        });
        const choice = row.querySelector('select');
        if (choice) {
            choice.addEventListener('change', (e) => {
                onChoice(e.target.value);
                dirty = true;
                fix();
                render();
            });
        }
        return row;
    }

    function renderOptions() {
        const info = data.models[machine.model];
        const std = info.standard;
        const box = $('options');
        box.innerHTML = '';

        if (info.chipsets.length > 1) {
            box.appendChild(option({
                id: 'ecs', checked: machine.chipset === 'ECS',
                label: 'Enhanced chipset (ECS): the Super Agnus and Denise chips of the later Amiga 500',
                hint: 'Needed for 1 MB of chip RAM. Most games and demos are made for the original chipset (OCS).',
                onCheck: (on) => { machine.chipset = on ? 'ECS' : 'OCS'; }
            }));
        }
        const chipRams = chipRamsOf(machine);
        const moreChip = chipRams.filter((c) => KB(c) > KB(std.chipRam));
        if (moreChip.length) {
            box.appendChild(option({
                id: 'chip', checked: KB(machine.chipRam) > KB(std.chipRam),
                label: 'More chip RAM, the memory the custom chips can read (pictures, sounds, copper lists):',
                choices: moreChip.map((c) => [c, size(c)]), value: KB(machine.chipRam) > KB(std.chipRam) ? machine.chipRam : moreChip[0],
                onCheck: (on) => { machine.chipRam = on ? moreChip[0] : std.chipRam; },
                onChoice: (v) => { machine.chipRam = v; }
            }));
        } else if (machine.model === 'A500' && machine.chipset === 'OCS') {
            box.appendChild(option({
                id: 'chip', checked: false, disabled: true,
                label: 'More chip RAM: 1 MB', hint: 'The original chipset (OCS) cannot use more than 512 KB of chip RAM: check ECS first.',
                onCheck: () => undefined
            }));
        }
        if (info.slowRam) {
            box.appendChild(option({
                id: 'slow', checked: machine.slowRam !== '0',
                label: 'Trapdoor expansion: 512 KB of "slow" RAM, at $C00000',
                hint: 'The most common upgrade of the Amiga 500. Only the CPU can use it, at the speed of the chip RAM.',
                onCheck: (on) => { machine.slowRam = on ? '512K' : '0'; }
            }));
        }
        const fastRams = data.fastRams.filter((f) => f !== '0');
        box.appendChild(option({
            id: 'fast', checked: machine.fastRam !== '0',
            label: 'Fast RAM expansion:',
            hint: 'Memory only the CPU can use, without waiting for the custom chips. The custom chips cannot read it.',
            choices: fastRams.map((f) => [f, size(f)]), value: machine.fastRam !== '0' ? machine.fastRam : (std.fastRam !== '0' ? std.fastRam : '4M'),
            onCheck: (on) => { machine.fastRam = on ? (std.fastRam !== '0' ? std.fastRam : '4M') : '0'; },
            onChoice: (v) => { machine.fastRam = v; }
        }));
        const otherCpus = info.cpus.filter((c) => c !== std.cpu);
        if (otherCpus.length) {
            box.appendChild(option({
                id: 'cpu', checked: machine.cpu !== std.cpu,
                label: `Other CPU (accelerator card) instead of the ${std.cpu}:`,
                choices: otherCpus.map((c) => [c, c]), value: machine.cpu !== std.cpu ? machine.cpu : otherCpus[0],
                onCheck: (on) => { machine.cpu = on ? otherCpus[0] : std.cpu; machine.fpu = machine.cpu >= '68040' ? true : on ? false : std.fpu; },
                onChoice: (v) => { machine.cpu = v; machine.fpu = v >= '68040'; }
            }));
        }
        const integrated = machine.cpu >= '68040';
        box.appendChild(option({
            id: 'fpu', checked: machine.fpu, disabled: machine.cpu < '68020',
            label: integrated ? `Floating point unit (FPU) of the ${machine.cpu}` : 'Floating point unit (FPU): a 68882 math coprocessor',
            hint: machine.cpu < '68020' ? 'A 68000 or 68010 has no FPU: choose a 68020 or more recent CPU first.'
                : integrated ? `Uncheck for a 68LC0${machine.cpu.slice(3)}, without FPU.` : 'Needed for the FPU instructions (fadd, fmul...).',
            onCheck: (on) => { machine.fpu = on; }
        }));
        box.appendChild(option({
            id: 'ntsc', checked: machine.video === 'NTSC',
            label: 'NTSC display (America, Japan): 60 frames per second instead of 50 (PAL, Europe)',
            hint: 'A frame is shorter: 262 lines instead of 312.',
            onCheck: (on) => { machine.video = on ? 'NTSC' : 'PAL'; }
        }));
    }

    function renderKickstart() {
        const info = data.models[machine.model];
        $('kickstart-own').checked = useKickstart;
        $('kickstart-path').textContent = machine.kickstart || 'No file chosen';
        $('kickstart-path').classList.toggle('empty', !machine.kickstart);
        $('kickstart-browse').disabled = !useKickstart;
        $('kickstart-original').textContent = `The ${info.name} was sold with Kickstart ${info.kickstart}.`;
    }

    function renderBuild() {
        const wanted = vasmOptions(machine);
        $('build').hidden = !data.build;
        if (!data.build) {
            return;
        }
        $('build-cpu').checked = setBuildCpu;
        $('build-label').innerHTML = `Assemble for the CPU of this Amiga: <code>${escape(wanted)}</code>`;
        const now = data.build.options || 'no CPU option (68000)';
        const newer = data.build.cpu > machine.cpu;
        $('build-hint').textContent = `Now in tasks.json: ${now}.` +
            (!setBuildCpu && newer ? ` Your build is for a more recent CPU than the ${machine.cpu}: the program can crash.` : '');
        $('build-hint').classList.toggle('warning', !setBuildCpu && newer);
    }

    /** Same rule as isTooSmallForAros in src/machine.ts */
    function tooSmallForAros(type) {
        const m = machine;
        if (m.slowRam !== '0' || m.fastRam !== '0') {
            return false;
        }
        return type === 'winuae' ? m.chipRam === '512K' && m.cpu >= '68030'
            : type === 'fs-uae' && ((m.chipRam === '512K' && m.cpu >= '68020') || (m.model === 'A600' && m.chipRam === '1M' && m.cpu >= '68030'));
    }

    function warnings() {
        const list = [];
        const kickstart = useKickstart && machine.kickstart;
        if (useKickstart && !machine.kickstart) {
            list.push('Choose the file of your Kickstart ROM, or uncheck "Use my own Kickstart ROM".');
        }
        const emulators = data.emulators.filter((e) => targets[e.name]);
        const types = emulators.map((e) => e.type);
        if (data.emulators.length && !emulators.length) {
            list.push('Check the launch configurations that must use this Amiga.');
        }
        if (machine.cpu >= '68040' && (types.includes('winuae') || types.includes('fs-uae'))) {
            list.push(`The profiler of the bundled emulators does not work with a ${machine.cpu}: choose a 68030 or older CPU to profile the program.`);
        }
        if (machine.model === 'CD32' && !kickstart && types.includes('winuae')) {
            list.push('The bundled WinUAE cannot start a CD32 with the free ROM: choose a Kickstart 3.1 ROM, or use another emulator.');
        }
        const small = emulators.filter((e) => !kickstart && !e.overrides.length && tooSmallForAros(e.type)).map((e) => EMULATORS[e.type]);
        if (small.length) {
            list.push(`${[...new Set(small)].join(' and ')} cannot start this computer with the free ROM: there is not enough memory for a ${machine.cpu}. Add fast RAM, or choose a Kickstart ROM.`);
        }
        if (machine.chipset === 'AGA') {
            list.push('A program that uses the AGA registers does not run on the Amiga 500, 500+, 600 or 3000.');
        }
        for (const e of emulators.filter((x) => x.overrides.length)) {
            list.push(`"${e.name}" chooses its machine in its emulator options (${e.overrides.join(' ')}): they have priority. Remove them from launch.json to use this one.`);
        }
        return list;
    }

    function renderSummary() {
        const info = data.models[machine.model];
        const rows = [
            ['Computer', info.name],
            ['CPU', `${machine.cpu}${machine.fpu ? (machine.cpu >= '68040' ? ' with its FPU' : ' + 68882 FPU') : ''}`],
            ['Chipset', { OCS: 'Original (OCS)', ECS: 'Enhanced (ECS)', AGA: 'Advanced Graphics (AGA)' }[machine.chipset]],
            ['Chip RAM', size(machine.chipRam)],
            ['Slow RAM', size(machine.slowRam)],
            ['Fast RAM', size(machine.fastRam)],
            ['Display', machine.video === 'PAL' ? 'PAL, 50 Hz' : 'NTSC, 60 Hz'],
            ['System ROM', useKickstart && machine.kickstart ? machine.kickstart.split(/[\\/]/).pop() : 'Free ROM of the emulator (AROS)']
        ];
        $('summary-picture').innerHTML = window.amigaPicture(machine.model);
        $('summary-table').innerHTML = rows.map(([k, v]) => `<tr><th>${k}</th><td>${escape(v)}</td></tr>`).join('');

        const emulators = $('emulators');
        if (data.emulators.length === 0) {
            emulators.innerHTML = '<li>A launch configuration will be created in <code>.vscode/launch.json</code>.</li>';
        } else {
            emulators.innerHTML = data.emulators.map((e, i) => {
                const blocked = !(useKickstart && machine.kickstart) &&
                    ((machine.model === 'CD32' && e.type === 'winuae') || tooSmallForAros(e.type));
                const state = e.overrides.length ? 'overridden' : blocked ? 'blocked' : 'ok';
                const mark = { ok: '', overridden: '!', blocked: '✗' }[state];
                const checked = targets[e.name];
                const now = checked ? '' : `<div class="now muted">${e.model ? `Keeps its machine: ${escape(e.model)}` : 'Not changed'}</div>`;
                return `<li class="${checked ? state : 'unchecked'}"><label><input type="checkbox" id="target-${i}" ${checked ? 'checked' : ''}/>` +
                    `<span>${escape(e.name)} <span class="muted">${escape(EMULATORS[e.type] || e.type)}</span>` +
                    `${checked && state !== 'ok' ? ` <span class="mark">${mark}</span>` : ''}</span></label>${now}</li>`;
            }).join('');
            data.emulators.forEach((e, i) => $(`target-${i}`).addEventListener('change', (event) => {
                targets[e.name] = event.target.checked;
                dirty = true;
                render();
            }));
        }
        $('warnings').innerHTML = warnings().map((w) => `<li>${escape(w)}</li>`).join('');
        $('apply').disabled = (useKickstart && !machine.kickstart) ||
            (data.emulators.length > 0 && !data.emulators.some((e) => targets[e.name]));
    }

    /** What the project has: the choices not saved are kept as long as it does not change */
    function source() {
        return JSON.stringify([data.machine, data.emulators, data.build]);
    }

    function render() {
        // The options are created again: the keyboard focus must not be lost
        const focused = document.activeElement?.id;
        for (const card of document.querySelectorAll('.model')) {
            const selected = card.dataset.model === machine.model;
            card.classList.toggle('selected', selected);
            card.setAttribute('aria-checked', String(selected));
        }
        $('model-description').textContent = data.models[machine.model].description;
        renderOptions();
        renderKickstart();
        renderBuild();
        renderSummary();
        if (focused && document.activeElement?.id !== focused) {
            $(focused)?.focus({ preventScroll: true });
        }
        vscode.setState({ machine, useKickstart, setBuildCpu, targets, dirty, source: source() });
    }

    $('kickstart-own').addEventListener('change', (e) => {
        useKickstart = e.target.checked;
        dirty = true;
        if (useKickstart && !machine.kickstart) {
            vscode.postMessage({ type: 'pickKickstart' });
        }
        render();
    });
    $('kickstart-browse').addEventListener('click', () => vscode.postMessage({ type: 'pickKickstart' }));
    $('build-cpu').addEventListener('change', (e) => {
        setBuildCpu = e.target.checked;
        dirty = true;
        render();
    });
    $('reset').addEventListener('click', () => {
        machine = standardOf(machine.model);
        useKickstart = false;
        dirty = true;
        render();
    });
    $('apply').addEventListener('click', () => {
        const chosen = { ...machine };
        if (!useKickstart) {
            delete chosen.kickstart;
        }
        $('status').textContent = '';
        const names = data.emulators.map((e) => e.name).filter((name) => targets[name]);
        vscode.postMessage({
            type: 'apply', machine: chosen, setBuildCpu: setBuildCpu && !!data.build, names: data.emulators.length ? names : undefined
        });
    });
    $('open-launch').addEventListener('click', () => vscode.postMessage({ type: 'openLaunch' }));

    window.addEventListener('message', (event) => {
        const message = event.data;
        switch (message.type) {
            case 'init': {
                data = message;
                // The view is loaded again each time its tab is shown: the choices not saved must stay
                const state = vscode.getState();
                const saved = state?.machine && data.models[state.machine.model] &&
                    (message.keepState || state.dirty || state.source === source()) ? state : undefined;
                machine = saved ? saved.machine : { ...standardOf(message.machine.model), ...message.machine };
                useKickstart = saved ? saved.useKickstart : !!message.machine.kickstart;
                setBuildCpu = saved ? saved.setBuildCpu : message.setBuildCpu;
                targets = Object.fromEntries(message.emulators.map((e) => [e.name, saved?.targets?.[e.name] ?? e.selected]));
                // keepState: the choices were just saved
                dirty = !!saved?.dirty && !message.keepState;
                $('folder').textContent = message.folder;
                renderModels();
                fix();
                render();
                if (message.error) {
                    $('status').textContent = message.error;
                    $('status').className = 'status error';
                }
                break;
            }
            case 'kickstart':
                if (message.path) {
                    machine.kickstart = message.path;
                    dirty = true;
                    useKickstart = true;
                } else if (!machine.kickstart) {
                    useKickstart = false;
                }
                render();
                break;
            case 'applied':
                $('status').textContent = message.text;
                $('status').className = 'status ' + (message.error ? 'error' : 'done');
                break;
        }
    });
    vscode.postMessage({ type: 'ready' });
})();
