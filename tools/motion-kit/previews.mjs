// tools/motion-kit/previews.mjs: every clip of the motion kit in ONE small file, for moving pictures (core roadmap 206 A2).
//
//   node tools/motion-kit/previews.mjs           writes motion-kit/previews.json
//   node tools/motion-kit/previews.mjs --check   fails when the file does not match the clips
//
// The Animations window of the app shows all clips at once, each moving on the person's own figure. The clips are 6 MB
// together; this file is about 100 KB on the wire. It is for small pictures only: no fingers, turns
// rounded to about half a degree. A clip that is chosen or used is always loaded whole.
//
// {format: 1, fps, rigs: [{nodes: [[name, parent, t, r, s]], humanoid: {bone: node}}],
//  clips: {<name>: {rig, seconds, keys, turns: [node], turn: base64, move?: node, at?: [x, y, z of every key, 1/1000]}}}
// `turn`: Int8, one block per node of `turns`, in it x of every key, then y, z, w; each value is the step from the key
// before it, times 127. Steps instead of values, and one part after the other, because that packs smaller.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGlb } from './glbjson.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../motion-kit');
export const FPS = 30; // at 15 a punch and a sword stroke are cut short by up to 40 cm, at 30 by under 3
const FINGER = /thumb|index|middle|ring|little|pinky/i;
const round = (/** @type {number[]} */ v) => v.map((x) => +x.toFixed(5) + 0);

/** a float accessor @param {any} json @param {Uint8Array} bin @param {number} i @returns {Float32Array} */
function floats(json, bin, i) {
	const a = json.accessors[i], v = json.bufferViews[a.bufferView], width = { SCALAR: 1, VEC3: 3, VEC4: 4 }[/** @type {'SCALAR'} */ (a.type)];
	if (a.componentType !== 5126 || !width || (v.byteStride && v.byteStride !== width * 4)) throw new Error('not a plain float accessor');
	const from = bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
	return new Float32Array(bin.buffer.slice(from, from + a.count * width * 4));
}

/** a track at an even number of keys @param {Float32Array} times @param {Float32Array} values @param {number} w @param {number} seconds @param {number} keys */
export function evenly(times, values, w, seconds, keys) {
	const out = [];
	let j = 0, was = /** @type {number[] | null} */ (null);
	for (let i = 0; i < keys; i++) {
		const t = keys > 1 ? (i / (keys - 1)) * seconds : 0;
		while (j < times.length - 2 && times[j + 1] <= t) j++;
		const b = Math.min(j + 1, times.length - 1), k = b > j ? Math.min(1, Math.max(0, (t - times[j]) / (times[b] - times[j]))) : 0;
		const near = w === 4 && [0, 1, 2, 3].reduce((s, d) => s + values[j * 4 + d] * values[b * 4 + d], 0) < 0 ? -1 : 1; // the short way round
		let v = Array.from({ length: w }, (_, d) => values[j * w + d] * (1 - k) + near * values[b * w + d] * k);
		if (w === 4) {
			const l = Math.hypot(...v) * (was && v.reduce((s, x, d) => s + x * /** @type {number[]} */ (was)[d], 0) < 0 ? -1 : 1);
			was = v = v.map((x) => x / l);
		}
		out.push(v);
	}
	return out;
}

/** @param {string} [kit] the motion-kit folder @returns {string} the file's text */
export function buildPreviews(kit = KIT) {
	/** @type {any[]} */
	const rigs = [];
	/** @type {Record<string, any>} */
	const clips = {};
	for (const clip of JSON.parse(fs.readFileSync(path.join(kit, 'clips.json'), 'utf8'))) {
		const { json, bin } = readGlb(fs.readFileSync(path.join(kit, clip.file)));
		const parent = new Map();
		json.nodes.forEach((/** @type {any} */ n, /** @type {number} */ i) => (n.children ?? []).forEach((/** @type {number} */ c) => parent.set(c, i)));
		const human = Object.entries(json.extensions.VRMC_vrm_animation.humanoid.humanBones).filter(([bone]) => !FINGER.test(bone)).map(([bone, v]) => [bone, /** @type {any} */ (v).node]);
		// the body's bones and all that holds them, parents first
		/** @type {number[]} */
		const keep = [];
		const add = (/** @type {number} */ i) => void (keep.includes(i) || (parent.has(i) && add(parent.get(i)), keep.push(i)));
		human.forEach(([, i]) => add(i));
		const at = new Map(keep.map((i, k) => [i, k]));
		const rig = {
			nodes: keep.map((i) => { const n = json.nodes[i]; return [n.name, at.get(parent.get(i)) ?? -1, round(n.translation ?? [0, 0, 0]), round(n.rotation ?? [0, 0, 0, 1]), round(n.scale ?? [1, 1, 1])]; }),
			humanoid: Object.fromEntries(human.map(([bone, i]) => [bone, at.get(i)]))
		};
		const same = JSON.stringify(rig);
		let no = rigs.findIndex((r) => JSON.stringify(r) === same);
		if (no < 0) no = rigs.push(rig) - 1;

		const anim = json.animations[0], tracks = anim.channels.map((/** @type {any} */ c) => { const s = anim.samplers[c.sampler]; if (s.interpolation === 'CUBICSPLINE') throw new Error(clip.name + ': curves are not read here'); return { node: at.get(c.target.node), path: c.target.path, times: floats(json, bin, s.input), values: floats(json, bin, s.output) }; });
		const seconds = Math.max(...tracks.map((/** @type {any} */ t) => t.times[t.times.length - 1])), keys = Math.max(2, Math.round(seconds * FPS) + 1);
		const turning = tracks.filter((/** @type {any} */ t) => t.path === 'rotation' && t.node !== undefined);
		const bytes = new Int8Array(turning.length * keys * 4);
		turning.forEach((/** @type {any} */ t, /** @type {number} */ b) => {
			const was = [0, 0, 0, 0];
			evenly(t.times, t.values, 4, seconds, keys).forEach((q, k) => q.forEach((x, d) => { const n = Math.round(x * 127); bytes[(b * 4 + d) * keys + k] = n - was[d]; was[d] = n; }));
		});
		/** @type {any} */
		const row = { rig: no, seconds: +seconds.toFixed(4), keys, turns: turning.map((/** @type {any} */ t) => t.node), turn: Buffer.from(bytes.buffer).toString('base64') };
		const hips = tracks.find((/** @type {any} */ t) => t.path === 'translation' && t.node === rig.humanoid.hips);
		if (hips) (row.move = hips.node), (row.at = evenly(hips.times, hips.values, 3, seconds, keys).flat().map((x) => Math.round(x * 1000)));
		clips[clip.name] = row;
	}
	return JSON.stringify({ format: 1, fps: FPS, rigs, clips }) + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const file = path.join(KIT, 'previews.json'), text = buildPreviews();
	if (process.argv.includes('--check')) {
		if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) throw new Error('motion-kit/previews.json does not match the clips: run node tools/motion-kit/previews.mjs');
	} else fs.writeFileSync(file, text);
	console.log(`previews.json: ${Object.keys(JSON.parse(text).clips).length} clips, ${(text.length / 1024).toFixed(0)} KB`);
}
