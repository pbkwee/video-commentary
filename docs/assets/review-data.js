// Coordinates describe the visible image in percent, from its top left corner.
export function rectangle(p, q) {
    const [x1, x2] = [Math.min(p.x, q.x), Math.max(p.x, q.x)];
    const [y1, y2] = [Math.min(p.y, q.y), Math.max(p.y, q.y)];
    return {x1, y1, x2, y2};
}

export function pictureBounds(width, height, videoWidth, videoHeight) {
    const scale = Math.min(width / videoWidth, height / videoHeight);
    const w = videoWidth * scale;
    const h = videoHeight * scale;
    return {left: (width - w) / 2, top: (height - h) / 2, width: w, height: h};
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const decisions = ['CUT', 'KEEP', 'SHORTEN'];
const kinds = [...decisions, 'NOTE', 'FIX', 'QUESTION', 'CROP_OUT', 'VOICE'];

export function readReview(data, duration = data?.video?.durationSeconds) {
    const video = data?.video;
    if (data?.version !== 1 || typeof video?.name !== 'string' || !video.name ||
            !Number.isSafeInteger(video.bytes) || video.bytes < 1 ||
            ![video.width, video.height].every(n => Number.isSafeInteger(n) && n > 0) ||
            !Number.isFinite(video.durationSeconds) || video.durationSeconds <= 0 || Math.abs(duration - video.durationSeconds) > .25 ||
            !Array.isArray(data.items) || !data.items.length || data.items.length > 5000) {
        throw new Error('Invalid review or video duration. Choose the original MP4.');
    }
    const ids = new Set();
    return data.items.map(item => {
        const {id, kind, text, createdAt, startSeconds, endSeconds, frameSeconds, areaPercent, recordingId} = item ?? {};
        const validTime = value => Number.isFinite(value) && value >= 0 && value <= duration + .01;
        if (typeof id !== 'string' || !uuid.test(id) || ids.has(id.toLowerCase()) ||
                !kinds.includes(kind) || typeof text !== 'string' || text.length > 4000 ||
                typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)) ||
                new Date(createdAt).toISOString() !== createdAt || !validTime(startSeconds) || !validTime(frameSeconds) ||
                (endSeconds !== null && (!validTime(endSeconds) || endSeconds <= startSeconds)) ||
                (decisions.includes(kind) && endSeconds === null) ||
                (kind === 'VOICE' && (typeof recordingId !== 'string' || !uuid.test(recordingId))) ||
                (kind === 'CROP_OUT' && !areaPercent)) {
            throw new Error('Invalid review item or timestamp.');
        }
        ids.add(id.toLowerCase());
        const clean = {id: id.toLowerCase(), kind, text, createdAt, startSeconds, endSeconds, frameSeconds};
        if (kind === 'VOICE') {
            clean.recordingId = recordingId.toLowerCase();
        }
        if (areaPercent != null) {
            const {x1, y1, x2, y2} = areaPercent;
            if (![x1, y1, x2, y2].every(n => Number.isFinite(n) && n >= 0 && n <= 100) || x1 >= x2 || y1 >= y2) {
                throw new Error('Invalid frame rectangle.');
            }
            clean.areaPercent = {x1, y1, x2, y2};
        }
        return clean;
    });
}
