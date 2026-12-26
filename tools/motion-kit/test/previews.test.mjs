// The small pictures of the motion kit: up to date, every clip in, and close to the whole clips.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildPreviews, evenly } from '../previews.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../motion-kit');
const text = fs.readFileSync(path.join(KIT, 'previews.json'), 'utf8'), file = JSON.parse(text);
const clips = JSON.parse(fs.readFileSync(path.join(KIT, 'clips.json'), 'utf8'));

test('previews.json is what the clips give', () => assert.ok(buildPreviews() === text, 'run node tools/motion-kit/previews.mjs'));

test('every clip is in it, as long as the whole one', () => {
	assert.deepEqual(Object.keys(file.clips), clips.map((c) => c.name));
	for (const c of clips) {
		const p = file.clips[c.name], rig = file.rigs[p.rig];
		assert.ok(Math.abs(p.seconds - c.duration) < 0.01, c.name);
		assert.equal(Buffer.from(p.turn, 'base64').length, p.turns.length * p.keys * 4, c.name);
		assert.ok(Object.keys(rig.humanoid).length >= 20, c.name + ' has a body');
		assert.equal(p.move, rig.humanoid.hips, c.name + ' moves by its hips');
	}
});

test('it stays small', () => assert.ok(zlib.gzipSync(text).length < 110 * 1024));

test('keys between two others lie on the short way round', () => {
	const [, half] = evenly(new Float32Array([0, 1]), new Float32Array([0, 0, 0, 1, 0, 0, -1, 0]), 4, 1, 3);
	assert.ok(Math.abs(Math.hypot(...half) - 1) < 1e-6);
});
