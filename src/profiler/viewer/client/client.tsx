import { render } from 'preact';
import styles from './client.module.css';
import { CpuProfileLayout } from './layout';
import { IProfileModel, buildModel, GetMemory } from './model';
import { VsCodeApi } from './vscodeApi';
import { ICpuProfileRaw, IErrorMessage, IAmigaProfileSplit } from './types';
import { disassembleCode } from './disassembly';
import { assignRoutineColors } from './palette';

// from HTML page
declare const PROFILE_URL: string;
declare let PROFILES: ICpuProfileRaw[];
declare let MODELS: IProfileModel[];

let container: HTMLDivElement = null;

async function Profiler() {
	document.body.style.overflow = 'hidden';
	const loader = document.createElement('div');
	loader.setAttribute('class', styles.spinner);

	document.body.appendChild(loader);
	try {
		console.time('fetch');
		const response = await fetch(PROFILE_URL);
		console.timeEnd('fetch');
		if(!response.ok)
			throw new Error(`${response.status} ${response.statusText}`);
		console.time('json');
		// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
		const obj = await response.json();
		console.timeEnd('json');

		if(obj['$id'] === 'IAmigaProfileSplit') {
			// split multi-frame profile
			const split = obj as IAmigaProfileSplit;
			PROFILES = [ split.firstFrame ];
			if(PROFILES[0].$base?.code)
				PROFILES[0].$base.objdump = disassembleCode(PROFILES[0].$base);
			PROFILES[0].screenshot = split.screenshots[0];
			for(let i = 1; i < split.numFrames; i++) {
				// dummy
				PROFILES.push({ screenshot: split.screenshots[i], nodes: [], startTime: 0, endTime: 0 });
			}
			// build model for first profile
			MODELS.push(buildModel(PROFILES[0]));
		} else {
			// regular single or multi-frame profile
			PROFILES = obj as ICpuProfileRaw[];
			MODELS.push(buildModel(PROFILES[0]));
			for(let i = 1; i < PROFILES.length; i++) {
				const memory = GetMemory(MODELS[i-1].memory, PROFILES[i-1].$amiga.dmaRecords);
				MODELS.push(buildModel(PROFILES[i], memory));
			}
		}

		assignRoutineColors(MODELS[0]);
		container = document.createElement('div');
		container.classList.add(styles.wrapper);
		document.body.appendChild(container);
		render(<CpuProfileLayout numFramesLoaded={1} />, container);

		// load rest of frames
		// eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
		if(obj['$id'] === 'IAmigaProfileSplit') {
			console.time('extra frames');
			const split = obj as IAmigaProfileSplit;
			for(let i = 1; i < split.numFrames; i++) {
				const url = PROFILE_URL.replace('.amigaprofile', `_${i.toString().padStart(2, '0')}.amigaprofile`);
				try {
					console.time('fetch');
					const response = await fetch(url);
					console.timeEnd('fetch');
					if(!response.ok)
						throw new Error(`${response.status} ${response.statusText}`);
					console.time('json');
					const profile = await response.json() as ICpuProfileRaw;
					console.timeEnd('json');
					PROFILES[i] = { screenshot: split.screenshots[i], ...profile };
				} catch(e) {
					// the memory of a frame comes from the one before: the next frames cannot be shown either
					const frames = i + 1 < split.numFrames ? `Frames ${i + 1} to ${split.numFrames}` : `Frame ${i + 1}`;
					VsCodeApi.postMessage<IErrorMessage>({
						type: 'error',
						text: `${frames} of the profile cannot be shown. Failed to load ${decodeURIComponent(url).replace(/^.*\//, '')}: ${(e as Error).message}`
					});
					break;
				}
				const memory = GetMemory(MODELS[i-1].memory, PROFILES[i-1].$amiga.dmaRecords);
				MODELS[i] = buildModel(PROFILES[i], memory);
				MODELS[i].duration = MODELS[0].duration;
				assignRoutineColors(MODELS[i]);
				render(<CpuProfileLayout numFramesLoaded={i+1} />, container);
			}
			console.timeEnd('extra frames');
		}
	} catch(e) {
		if(container)
			container.remove();
		const error = document.createElement('div');
		error.setAttribute('class', styles.error);
		error.innerText = `Failed to load ${decodeURIComponent(PROFILE_URL)}:\n${(e as Error).stack}`;
		document.body.appendChild(error);
	} finally {
		document.body.removeChild(loader);
	}
}

// MAIN ENTRY POINT
console.log("client.tsx START: " + new Date().toLocaleString());

window.onerror = (event: Event | string, source?: string, lineno?: number, colno?: number, error?: Error) => {
	VsCodeApi.postMessage<IErrorMessage>({
		type: 'error',
		text: 'Amiga Internal Error: ' + (error?.message ?? event.toString())
	});
};

// disable text selection with shift+click. disturbs multi-select in objdump. https://stackoverflow.com/a/54101500
["keyup", "keydown"].forEach((event) => {
	window.addEventListener(event, (e: KeyboardEvent) => {
		document.onselectstart = () => !(e.key === "Shift" && e.shiftKey);
	});
});

void Profiler();
