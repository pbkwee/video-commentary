import assert from 'node:assert/strict';
import {test} from 'node:test';
import {makeTake, readTake, checkRecording} from '../docs/assets/commentary-media.js';

const video = new File(['fixture'], 'A "quoted" scène.MP4');
const recordingId = '6abb5741-d543-4cd6-b320-101891a06787';
const videoId = 'd56f26d0-9800-46c2-9918-af9368494f30';
const pcm = new Blob([Buffer.from('000080000000ffff7f', 'hex')]);
const anchors = [
    {audioFrame: 0, videoSeconds: 20, playing: true, playbackRate: 1},
    {audioFrame: 2, videoSeconds: 21, playing: false, playbackRate: 1},
    {audioFrame: 2, videoSeconds: 3, playing: true, playbackRate: 0.5}
];
const inputs = {pcm, sampleRate: 48000, anchors, kind: 'NARRATION', video, videoId, recordingId};
const {wav, metadata} = makeTake(inputs);

// Signed min, zero, max, followed by the RIFF pad.
const javaBytes = Buffer.from(
    '524946464600000057415645666d742028000000feff010080bb0000803202000300180016001800' +
    '040000000100000000001000800000aa00389b716461746109000000000080000000ffff7f00', 'hex');
const javaTimeline = {
    videoId, recordingId, videoName: video.name, sampleRate: 48000, channels: 1, bitsPerSample: 24,
    frames: 3, durationSeconds: 3 / 48000, anchors: anchors.map(a => ({...a, audioSeconds: a.audioFrame / 48000}))
};

test('local take matches server PCM and preserves pause and backward seek at the same frame', async () => {
    assert.deepEqual(Buffer.from(await wav.arrayBuffer()), javaBytes);
    assert.equal(wav.type, 'audio/wav');
    assert.equal(metadata.videoOid, null);
    assert.equal(metadata.videoName, video.name);
    assert.equal(metadata.videoBytes, video.size);
    assert.equal(metadata.wavName, 'A _quoted_ scène-' + recordingId + '.wav');
    assert.equal(metadata.wavPath, metadata.wavName);
    assert.equal(metadata.jsonPath, metadata.jsonName);
    assert.deepEqual(metadata.anchors, javaTimeline.anchors);
    const imported = await readTake(wav, JSON.parse(JSON.stringify(metadata)), video);
    assert.deepEqual(imported.metadata, metadata);
    assert.deepEqual(Buffer.from(await imported.wav.arrayBuffer()), javaBytes);
});

test('stereo WAV preserves frame times, interleaved samples and the left/right channel mask', async () => {
    const samples = Buffer.from('000080ffff7f000040000020000000000000', 'hex');
    const stereo = makeTake({...inputs, channels: 2, pcm: new Blob([samples])});
    const bytes = Buffer.from(await stereo.wav.arrayBuffer());
    assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
    assert.equal(bytes.readUInt16LE(22), 2);
    assert.equal(bytes.readUInt32LE(28), inputs.sampleRate * 6);
    assert.equal(bytes.readUInt16LE(32), 6);
    assert.equal(bytes.readUInt16LE(34), 24);
    assert.equal(bytes.readUInt32LE(40), 3);
    assert.equal(bytes.readUInt32LE(64), samples.length);
    assert.deepEqual(bytes.subarray(68), samples);
    assert.deepEqual(stereo.metadata, {...metadata, channels: 2});
    const restored = await readTake(stereo.wav, stereo.metadata, video);
    assert.deepEqual(restored.metadata, stereo.metadata);
    assert.deepEqual(Buffer.from(await restored.wav.arrayBuffer()), bytes);
    await assert.rejects(readTake(stereo.wav, metadata, video), /WAV/);
    await assert.rejects(readTake(wav, stereo.metadata, video), /WAV/);
    assert.throws(() => makeTake({...inputs, channels: 2}), /frames/);
    for (const channels of [0, 3, 1.5, '2', null]) {
        await assert.rejects(readTake(stereo.wav, {...stereo.metadata, channels}, video), /mono or stereo/);
        assert.throws(() => makeTake({...inputs, channels}), /mono or stereo/);
    }
});

test('legacy and current server timelines preserve identity, ignore all supplied paths and omit unknown fields', async () => {
    const legacy = await readTake(new Blob([javaBytes]), javaTimeline, video);
    assert.equal(legacy.metadata.kind, null);
    assert.equal(legacy.metadata.videoOid, null);
    for (const videoOid of [0, 123]) {
        const supplied = {
            ...javaTimeline, videoOid, kind: 'COMMENT', videoPath: '/tmp/file.mp4',
            wavName: '../file.wav', jsonName: '../file.json', wavPath: '/file.wav', jsonPath: '/file.json', extra: 1,
            anchors: javaTimeline.anchors.map(anchor => ({...anchor, extra: 1}))
        };
        const imported = await readTake(new Blob([javaBytes]), supplied, video);
        assert.deepEqual(imported.metadata, {...metadata, videoOid, kind: 'COMMENT'});
        assert.equal(imported.wav.type, 'audio/wav');
    }
});

test('even frames need no padding and a long Unicode stem leaves space for separate take IDs', async () => {
    const longVideo = new File(['v'], '界'.repeat(84) + '.mp4');
    const even = makeTake({...inputs, video: longVideo, pcm: pcm.slice(0, 6)});
    assert.equal(even.wav.size, 74);
    assert.equal(Buffer.byteLength(even.metadata.jsonName), 255);
    assert.equal(even.metadata.jsonName, '界'.repeat(71) + '-' + recordingId + '.json');
    assert.equal((await readTake(even.wav, even.metadata, longVideo)).metadata.frames, 2);
    const other = makeTake({...inputs, recordingId: crypto.randomUUID(), video: longVideo});
    assert.notEqual(other.metadata.wavName, even.metadata.wavName);
});

test('only the header and optional padding byte are read during import', async () => {
    const slices = [];
    class CheckedBlob extends Blob {
        slice(start, end, type) {
            const part = super.slice(start, end, type);
            if (!type) {
                slices.push(part.size);
            }
            return part;
        }
        arrayBuffer() {
            throw new Error('Unexpected full file read');
        }
    }
    await readTake(new CheckedBlob([javaBytes]), javaTimeline, video);
    assert.deepEqual(slices, [68, 1]);
});

test('reject mismatched videos, malformed metadata and unsafe IDs', async () => {
    await assert.rejects(readTake(wav, metadata, new File(['fixture'], 'different.mp4')), /filename/);
    await assert.rejects(readTake(wav, metadata, new File(['changed bytes'], video.name)), /size/);
    for (const change of [
        {videoId: null}, {recordingId: '../a'}, {videoOid: -1}, {videoOid: 2 ** 53}, {videoBytes: null},
        {kind: 'OTHER'}, {frames: 3.5}, {channels: 2}, {bitsPerSample: 16}, {durationSeconds: 5},
        {sampleRate: 7999}, {sampleRate: 192001}, {sampleRate: '48000'}, {anchors: []}, {anchors: [null]},
        {anchors: javaTimeline.anchors.slice(1)}, {anchors: [...javaTimeline.anchors, javaTimeline.anchors[0]]}
    ]) {
        await assert.rejects(readTake(wav, {...metadata, ...change}, video));
    }
    for (const change of [
        {videoSeconds: Infinity}, {videoSeconds: -1}, {playing: 'false'}, {audioSeconds: 7},
        {audioFrame: 0.5}, {audioFrame: 4}, {playbackRate: 0}, {playbackRate: NaN}
    ]) {
        const changed = [metadata.anchors[0], {...metadata.anchors[1], ...change}];
        await assert.rejects(readTake(wav, {...metadata, anchors: changed}, video));
    }
});

test('reject incomplete frames, oversize recordings, damaged headers, wrong padding and extra bytes', async () => {
    assert.throws(() => makeTake({...inputs, pcm: new Blob()}), /frames/);
    assert.throws(() => makeTake({...inputs, pcm: pcm.slice(0, 8)}), /frames/);
    assert.throws(() => makeTake({...inputs, pcm: {size: 0xffffffff}}), /limit/);
    for (const offset of [0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 38, 40, 44, 59, 60, 64, 77]) {
        const changed = Buffer.from(javaBytes);
        changed[offset] ^= 1;
        await assert.rejects(readTake(new Blob([changed]), metadata, video), /WAV/);
    }
    await assert.rejects(readTake(wav.slice(0, -1), metadata, video), /WAV/);
    await assert.rejects(readTake(new Blob([wav, 'more']), metadata, video), /WAV/);
});

test('recording date survives a round trip and older timelines remain undated', async () => {
    const createdAt = '2026-02-03T11:22:33.456Z';
    const take = makeTake({...inputs, createdAt});
    assert.equal((await readTake(take.wav, take.metadata, video)).metadata.createdAt, createdAt);
    assert.equal((await readTake(wav, javaTimeline, video)).metadata.createdAt, null);
    for (const invalid of ['2026-02-30T11:22:33.456Z', 'yesterday', 100, {}]) {
        await assert.rejects(readTake(wav, {...metadata, createdAt: invalid}, video), /UTC recording date/);
    }
});

test('review video differences without bypassing recording validation', async () => {
    const selected = {name: 'Complete.mp4', size: 123456, duration: 35};
    const original = {...metadata, videoDurationSeconds: 30};
    const options = {reviewMismatch: true};
    const take = await readTake(wav, original, selected, options);
    assert.deepEqual(take.mismatch.differences, ['filename', 'size', 'duration']);
    assert.equal(take.mismatch.duration, 30);
    assert.equal(take.metadata.videoDurationSeconds, 35);
    assert.equal(take.metadata.videoBytes, selected.size);
    assert.equal(take.metadata.videoName, selected.name);
    assert.deepEqual(take.metadata.anchors, original.anchors);
    const legacy = await readTake(wav, metadata, {...selected, name: video.name}, options);
    assert.deepEqual(legacy.mismatch.differences, ['size']);
    assert.equal(legacy.mismatch.duration, undefined);
    await assert.rejects(readTake(wav.slice(1), original, selected, options), /WAV/);
    await assert.rejects(readTake(wav, {...original, videoDurationSeconds: -1}, selected, options), /Invalid video/);
});

test('signal warnings distinguish digital silence, noise, a single click and sustained negative PCM', async () => {
    const bytes = Buffer.alloc(48001 * 3);
    const check = () => checkRecording(makeTake({...inputs, pcm: new Blob([bytes])}));
    assert.equal(await check(), 'Silent');
    bytes.fill(0xff);
    assert.equal(await check(), 'Little or no signal');
    bytes.writeIntLE(-8388608, 0, 3);
    assert.equal(await check(), 'Little or no signal');
    for (let i = 47041; i < 48001; i++) {
        bytes.writeIntLE(-50000, i * 3, 3);
    }
    assert.equal(await check(), '');
});

test('stereo warnings count each frame once and hear a signal on either channel', async () => {
    const bytes = Buffer.alloc(48000 * 6);
    const check = () => checkRecording(makeTake({...inputs, channels: 2, pcm: new Blob([bytes])}));
    assert.equal(await check(), 'Silent');
    for (let i = 0; i < 480; i++) {
        bytes.writeIntLE(-50000, i * 6, 3);
        bytes.writeIntLE(50000, i * 6 + 3, 3);
    }
    assert.equal(await check(), 'Little or no signal');
    for (let i = 47520; i < 48000; i++) {
        bytes.writeIntLE(-50000, i * 6 + 3, 3);
    }
    assert.equal(await check(), '');
});
