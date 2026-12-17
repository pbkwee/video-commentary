// Run with node test/commentary-zip.test.mjs
import assert from 'node:assert/strict';
import {createZip, readZip, recordingParts} from '../docs/assets/commentary-zip.js';

const wav = new Uint8Array([82, 73, 70, 70, 1, 2, 3]);
const json = '{"videoSeconds":12.5}';
const stored = await createZip([
    {name: 'scène.wav', blob: new Blob([wav])},
    {name: 'scène.json', blob: new Blob([json])}
]);
assert.equal(stored.type, 'application/zip');
const roundTrip = await readZip(new File([stored], 'sample.zip'));
assert.deepEqual(roundTrip.map(entry => entry.name), ['scène.wav', 'scène.json']);
assert.equal(roundTrip[0].blob.type, 'audio/wav');
assert.equal(roundTrip[1].blob.type, 'application/json');
assert.deepEqual(new Uint8Array(await roundTrip[0].blob.arrayBuffer()), wav);
assert.equal(await roundTrip[1].blob.text(), json);

for (const name of ['../clip.wav', '/clip.wav', 'parent\\clip.wav', 'C:clip.wav', 'clip\u0000.wav', 'clip.png', '界'.repeat(85) + '.wav']) {
    await assert.rejects(createZip([{name, blob: new Blob(['x'])}]), /plain WAV and JSON filenames/);
}
await assert.rejects(createZip([
    {name: 'Scène.WAV', blob: new Blob(['x'])},
    {name: 'sce\u0300ne.wav', blob: new Blob(['x'])}
]), /duplicate filenames/);
const reviews = Array.from({length: 1001}, (_, i) => ({
    metadata: {wavName: i + '.wav', jsonName: i + '.json'}, wav: new Blob([wav])
}));
const [complete] = recordingParts(reviews.slice(0, 112));
const recovered = await readZip(await createZip(complete));
assert.deepEqual(recovered.map(e => e.name), complete.map(e => e.name));
assert.equal(recovered.length, 224);
assert.deepEqual(recordingParts(reviews).map(entries => entries.length), [2002]);
const pair = reviews.slice(0, 2);
const exactBytes = (await createZip(recordingParts(pair)[0])).size;
assert.equal(recordingParts(pair, exactBytes).length, 1);
assert.equal(recordingParts(pair, exactBytes - 1).length, 2);
// Force a split with the annotations included in the exact byte budget.
const annotated = pair.map((take, i) => ({...take, metadata: {...take.metadata, recordingId: String(i)}}));
const note = {kind: 'NOTE', text: 'scène'};
const voices = annotated.map(({metadata}) => ({kind: 'VOICE', recordingId: metadata.recordingId}));
const review = {version: 1, items: [note, ...voices]};
const [together] = recordingParts(annotated, undefined, review);
const limit = (await createZip(together)).size;
assert.equal(recordingParts(annotated, limit, review).length, 1);
const parts = recordingParts(annotated, limit - 1, review);
assert.equal(parts.length, 2);
for (const [index, entries] of parts.entries()) {
    const archive = await createZip(entries);
    assert.ok(archive.size < limit);
    const files = await readZip(archive);
    assert.deepEqual(files.map(file => file.name), [index + '.wav', index + '.json', 'review.json']);
    assert.deepEqual(JSON.parse(await files[2].blob.text()).items, index ? [voices[1]] : [note, voices[0]]);
}
const large = new Blob(['x']);
Object.defineProperty(large, 'size', {value: 1024 ** 3});
assert.deepEqual(recordingParts(reviews.slice(0, 2).map(t => ({...t, wav: large})))
    .map(entries => entries.map(e => e.name)), [['0.wav', '0.json'], ['1.wav', '1.json']]);
await assert.rejects(createZip([]), /empty/);
await assert.rejects(createZip([{name: 'empty.wav', blob: new Blob()}]), /empty file/);
const oversized = new Blob(['x']);
Object.defineProperty(oversized, 'size', {value: 8 * 1024 ** 2 + 1});
await assert.rejects(createZip([{name: 'large.json', blob: oversized}]), /8 MiB limit/);
const oversizedWav = new Blob(['x']);
Object.defineProperty(oversizedWav, 'size', {value: 2 * 1024 ** 3});
await assert.rejects(createZip([
    {name: 'large.wav', blob: oversizedWav},
    {name: 'small.json', blob: new Blob(['{}'])}
]), /2 GiB/);

async function rejectsArchiveChanges(archive, edit, expectation = /corrupt/) {
    const bytes = new Uint8Array(await archive.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const end = bytes.length - 22;
    const directory = view.getUint32(end + 16, true);
    edit(bytes, view, directory);
    await assert.rejects(readZip(new File([bytes], 'changed.zip')), expectation);
}

await assert.rejects(readZip(stored.slice(0, -1)), /corrupt/);
await rejectsArchiveChanges(stored, (bytes, view) => {
    const data = 30 + view.getUint16(26, true);
    bytes[data] ^= 1;
});
await rejectsArchiveChanges(stored, (bytes, view, directory) => {
    bytes[directory + 46] = 'b'.charCodeAt(0);
});
await rejectsArchiveChanges(stored, (bytes, view, directory) => {
    // Match the original encoded name length so the central directory remains structurally valid.
    const name = new TextEncoder().encode('../abc.wav');
    assert.equal(name.length, view.getUint16(directory + 28, true));
    bytes.set(name, directory + 46);
    bytes.set(name, 30);
}, /plain WAV and JSON filenames/);
await rejectsArchiveChanges(stored, (bytes, view, directory) => {
    view.setUint16(directory + 8, 0x801, true); // Encrypted entry.
}, /unsupported file format/);
await rejectsArchiveChanges(stored, (bytes, view, directory) => {
    view.setUint16(directory + 4, 0x314, true); // Unix creator.
    view.setUint32(directory + 38, 0xa0000000, true); // Symbolic link.
}, /regular files/);

// Legacy streaming ZIP with UTF-8 filenames, DEFLATE and trailing data descriptors.
const legacy = new Blob([Buffer.from(
    'UEsDBBQACAgIANgYj10AAAAAAAAAAAAAAAATAAAAYW5jaWVubmUgc2PDqG5lLndhdu3QgQAAAACAIMz9TRYphAoD' +
    'BgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwY' +
    'MGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDA' +
    'gAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAED' +
    'BgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwYMGDAgAEDBgwY' +
    'MGDAgAEDBgwYMGDAgAEDBgwYMFADUEsHCOOVBWsuAQAAAAABAFBLAwQUAAgICADYGI9dAAAAAAAAAAAAAAAAFAAA' +
    'AGFuY2llbm5lIHNjw6huZS5qc29uq1bKzsxLUbJScvb39XX1C1GqBQBQSwcI4UZVihQAAAASAAAAUEsBAhQAFAAI' +
    'CAgA2BiPXeOVBWsuAQAAAAABABMAAAAAAAAAAAAAAAAAAAAAAGFuY2llbm5lIHNjw6huZS53YXZQSwECFAAUAAgI' +
    'CADYGI9d4UZVihQAAAASAAAAFAAAAAAAAAAAAAAAAABvAQAAYW5jaWVubmUgc2PDqG5lLmpzb25QSwUGAAAAAAIA' +
    'AgCDAAAAxQEAAAAA', 'base64')]);
const compressed = await readZip(legacy);
assert.deepEqual(compressed.map(entry => entry.name), ['ancienne scène.wav', 'ancienne scène.json']);
assert.deepEqual(new Uint8Array(await compressed[0].blob.arrayBuffer()), new Uint8Array(65_536).fill(87));
assert.equal(await compressed[1].blob.text(), '{"kind":"COMMENT"}');
await rejectsArchiveChanges(legacy, (bytes, view, directory) => {
    // Forge a tiny expanded size consistently in the directory and descriptor.
    const end = 30 + view.getUint16(26, true) + view.getUint16(28, true) + view.getUint32(directory + 20, true);
    assert.equal(view.getUint32(end, true), 0x08074b50);
    view.setUint32(end + 12, 1, true);
    view.setUint32(directory + 24, 1, true);
});
await rejectsArchiveChanges(legacy, (bytes, view) => {
    const data = 30 + view.getUint16(26, true) + view.getUint16(28, true);
    bytes[data] ^= 0xff;
});


// The first even file count beyond the classic ZIP field must survive a round trip.
const tiny = new Blob(['x']);
const many = await createZip(Array.from({length: 65536}, (_, i) => ({
    name: Math.floor(i / 2) + (i % 2 ? '.json' : '.wav'), blob: tiny
})));
const manyBytes = await many.arrayBuffer();
assert.equal((await readZip(new Blob([manyBytes]))).length, 65536);
await rejectsArchiveChanges(new Blob([manyBytes]), (bytes, view) => {
    const locator = bytes.length - 22 - 20;
    view.setBigUint64(locator + 8, 0n, true);
});
