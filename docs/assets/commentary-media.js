const headerBytes = 68;
const encoder = new TextEncoder();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function frameBytes(channels) {
    if (channels !== 1 && channels !== 2) {
        throw new Error('Choose a mono or stereo recording.');
    }
    return 3 * channels;
}

export function audioFormat({sampleRate, channels}) {
    return sampleRate / 1000 + ' kHz · 24-bit · ' + (channels === 2 ? 'Stereo' : 'Mono');
}

function wavHeader(sampleRate, frames, channels) {
    const stride = frameBytes(channels);
    if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
        throw new Error('The audio sample rate must be between 8 and 192 kHz.');
    }
    if (!Number.isSafeInteger(frames) || frames < 1) {
        throw new Error('The recording needs complete 24-bit audio frames.');
    }
    const size = frames * stride;
    const riffSize = headerBytes - 8 + size + size % 2;
    if (riffSize > 0xffffffff) {
        throw new Error('The recording exceeds the WAV size limit.');
    }

    const header = new Uint8Array(headerBytes);
    const view = new DataView(header.buffer);
    header.set(encoder.encode('RIFF'));
    view.setUint32(4, riffSize, true);
    header.set(encoder.encode('WAVEfmt '), 8);
    view.setUint32(16, 40, true);
    view.setUint16(20, 0xfffe, true); // WAVE_FORMAT_EXTENSIBLE
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * stride, true);
    view.setUint16(32, stride, true);
    view.setUint16(34, 24, true);
    view.setUint16(36, 22, true);
    view.setUint16(38, 24, true);
    view.setUint32(40, channels === 1 ? 4 : 3, true); // Front center or front left and right
    header.set([1, 0, 0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113], 44); // PCM subtype GUID
    header.set(encoder.encode('data'), 60);
    view.setUint32(64, size, true);
    return header;
}

function takeMetadata(video, frames, data, imported) {
    const {name: videoName, size: videoBytes} = video;
    const {videoId, videoOid = null, recordingId, kind = null, sampleRate, anchors} = data;
    if (typeof videoId !== 'string' || !uuid.test(videoId) || typeof recordingId !== 'string' || !uuid.test(recordingId)
            || (videoOid !== null && (!Number.isSafeInteger(videoOid) || videoOid < 0))) {
        throw new Error('The video or recording ID is invalid.');
    }
    const {createdAt = null} = data;
    // Older reviews have no wall clock. Never substitute the time of import.
    if (createdAt !== null && (typeof createdAt !== 'string' || createdAt.length !== 24 ||
            !Number.isFinite(Date.parse(createdAt)) || new Date(createdAt).toISOString() !== createdAt)) {
        throw new Error('Invalid UTC recording date.');
    }
    if (kind !== null && kind !== 'COMMENT' && kind !== 'NARRATION') {
        throw new Error('Unknown recording kind.');
    }
    if (!Array.isArray(anchors) || anchors[0]?.audioFrame !== 0) {
        throw new Error('The recording needs a video timestamp at the first audio frame.');
    }
    // Pause, resume and seek events may share a frame. Preserve their order and allow backward video seeks.
    let previous = 0;
    const timings = anchors.map(anchor => {
        const {audioFrame, videoSeconds, playing, playbackRate} = anchor ?? {};
        if (!Number.isSafeInteger(audioFrame) || audioFrame < previous || audioFrame > frames
                || !Number.isFinite(videoSeconds) || videoSeconds < 0 || typeof playing !== 'boolean'
                || !Number.isFinite(playbackRate) || playbackRate <= 0) {
            throw new Error('Invalid frame order, video timestamp or playback state in the timeline.');
        }
        const audioSeconds = audioFrame / sampleRate;
        if (imported && anchor.audioSeconds !== audioSeconds) {
            throw new Error('An audio timestamp does not match its frame.');
        }
        previous = audioFrame;
        return {audioFrame, audioSeconds, videoSeconds, playing, playbackRate};
    });

    // Derive every path from the selected File and validated UUID. Ignore paths supplied by imported JSON.
    if (!videoName || videoName === '.' || videoName === '..' || /[/\\\x00-\x1f\x7f-\x9f]/.test(videoName)) {
        throw new Error('Choose a video with a filename free of path separators and control characters.');
    }
    const videoPath = videoName.replace(/[<>:"|?*]/g, '_');
    const dot = videoPath.lastIndexOf('.');
    const stem = (dot < 0 ? videoPath : videoPath.slice(0, dot)).replace(/^[.\s]+/, '').trimEnd();
    // Leave 42 bytes for "-<UUID>.json" within a 255-byte filename. encodeInto keeps whole Unicode characters.
    const bytes = new Uint8Array(213);
    const {written} = encoder.encodeInto(stem, bytes);
    const base = (new TextDecoder().decode(bytes.subarray(0, written)) || 'commentary') + '-' + recordingId;
    const wavName = base + '.wav';
    const jsonName = base + '.json';
    return {
        kind, createdAt, videoId, videoOid, videoName, videoBytes, videoPath, recordingId,
        wavName, wavPath: wavName, jsonName, jsonPath: jsonName,
        sampleRate, channels: data.channels, bitsPerSample: 24, frames, durationSeconds: frames / sampleRate, anchors: timings
    };
}

export function makeTake({pcm, sampleRate, channels = 1, anchors, kind, video, videoId, recordingId, createdAt}) {
    const frames = pcm.size / frameBytes(channels);
    const header = wavHeader(sampleRate, frames, channels);
    const metadata = takeMetadata(video, frames, {sampleRate, channels, anchors, kind, videoId, recordingId, createdAt}, false);
    // The optional RIFF pad belongs to the file but lies outside the audio data chunk.
    const wav = new Blob([header, pcm, new Uint8Array(pcm.size % 2)], {type: 'audio/wav'});
    return {wav, metadata};
}

export async function readTake(wav, metadata, video, destination = video) {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        throw new Error('Choose a recording timeline in JSON format.');
    }
    if (metadata.videoName !== video.name) {
        throw new Error('The video filename differs from the recording. Choose the original video.');
    }
    if (metadata.videoBytes !== undefined && metadata.videoBytes !== video.size) {
        throw new Error('The video size differs from the recording. Choose the original video.');
    }
    const {sampleRate, frames, channels} = metadata;
    const expected = wavHeader(sampleRate, frames, channels);
    if (metadata.bitsPerSample !== 24 || metadata.durationSeconds !== frames / sampleRate) {
        throw new Error('The timeline must describe 24-bit audio with a matching duration.');
    }
    const size = frames * frameBytes(channels);
    const actual = new Uint8Array(await wav.slice(0, headerBytes).arrayBuffer());
    if (wav.size !== headerBytes + size + size % 2 || expected.some((byte, index) => byte !== actual[index])) {
        throw new Error('The WAV header or file size differs from the recording timeline.');
    }
    if (size % 2 && new Uint8Array(await wav.slice(-1).arrayBuffer())[0] !== 0) {
        throw new Error('The WAV padding byte is invalid.');
    }
    return {wav: wav.slice(0, wav.size, 'audio/wav'), metadata: takeMetadata(destination, frames, metadata, true)};
}
