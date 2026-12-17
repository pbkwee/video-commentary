// PKWARE APPNOTE §4.3. Use ZIP64 end records when a count exceeds the classic field.
const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
const DESCRIPTOR_SIGNATURE = 0x08074b50;
const LOCAL_BYTES = 30;
const CENTRAL_BYTES = 46;
const END_BYTES = 22;
const UTF8 = 1 << 11;
const DATA_DESCRIPTOR = 1 << 3;
const DEFLATE_OPTIONS = 6;
const STORED = 0;
const DEFLATE = 8;
const ZIP64_END = 0x06064b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_BYTES = 56 + 20;
const COUNT_SENTINEL = 0xffff;
const MAX_BYTES = 2 * 1024 ** 3;
const MAX_JSON_BYTES = 8 * 1024 ** 2;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const crcTable = Uint32Array.from({length: 256}, (_, byte) => {
    for (let bit = 0; bit < 8; bit++) {
        byte = (byte >>> 1) ^ ((byte & 1) ? 0xedb88320 : 0);
    }
    return byte;
});

function corruptZip() {
    return new Error('This ZIP is incomplete or corrupt.');
}

function checkName(name, nameBytes, seen) {
    if (nameBytes.length > 255 || !/^.+\.(wav|json)$/iu.test(name)
            || /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/u.test(name)) {
        throw new Error('A commentary ZIP must use plain WAV and JSON filenames.');
    }
    const key = name.normalize('NFC').toLowerCase();
    if (seen.has(key)) {
        throw new Error('This ZIP contains duplicate filenames.');
    }
    seen.add(key);
}

function checkSize(name, size, totalSize) {
    if (size < 1) {
        throw new Error('A commentary ZIP contains an empty file.');
    }
    if (name.toLowerCase().endsWith('.json') && size > MAX_JSON_BYTES) {
        throw new Error('A timeline JSON file exceeds the 8 MiB limit.');
    }
    if (totalSize > MAX_BYTES) {
        throw new Error('A commentary ZIP exceeds the 2 GiB uncompressed size limit.');
    }
}

function updateCrc(crc, bytes) {
    for (let index = 0; index < bytes.length; index++) {
        crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[index]) & 0xff];
    }
    return crc;
}

async function blobCrc(blob) {
    let crc = -1;
    const reader = blob.stream().getReader();
    try {
        while (true) {
            const {done, value} = await reader.read();
            if (done) {
                return (crc ^ -1) >>> 0;
            }
            crc = updateCrc(crc, value);
        }
    } finally {
        reader.releaseLock();
    }
}

function putLocalHeader(entry, crc) {
    const header = new Uint8Array(LOCAL_BYTES + entry.nameBytes.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, LOCAL_SIGNATURE, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, UTF8, true);
    view.setUint16(12, 0x21, true); // January 1, 1980 in DOS date format.
    view.setUint32(14, crc, true);
    view.setUint32(18, entry.blob.size, true);
    view.setUint32(22, entry.blob.size, true);
    view.setUint16(26, entry.nameBytes.length, true);
    header.set(entry.nameBytes, LOCAL_BYTES);
    return header;
}

function putCentralHeader(entry, crc, localOffset) {
    const header = new Uint8Array(CENTRAL_BYTES + entry.nameBytes.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, CENTRAL_SIGNATURE, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 20, true);
    view.setUint16(8, UTF8, true);
    view.setUint16(14, 0x21, true);
    view.setUint32(16, crc, true);
    view.setUint32(20, entry.blob.size, true);
    view.setUint32(24, entry.blob.size, true);
    view.setUint16(28, entry.nameBytes.length, true);
    view.setUint32(42, localOffset, true);
    header.set(entry.nameBytes, CENTRAL_BYTES);
    return header;
}

// Keep each WAV beside its timeline so every part can be imported independently.
export function recordingParts(selection, partBytes = MAX_BYTES, review) {
    const parts = [];
    const linked = new Map();
    const notes = [];
    for (const item of review?.items ?? []) {
        if (item.recordingId) {
            if (!linked.has(item.recordingId)) {
                linked.set(item.recordingId, []);
            }
            linked.get(item.recordingId).push(item);
        } else {
            notes.push(item);
        }
    }
    // Each stored entry repeats the UTF-8 filename in the local and central headers.
    const overhead = name => LOCAL_BYTES + CENTRAL_BYTES + 2 * encoder.encode(name).length;
    const jsonBytes = data => encoder.encode(JSON.stringify(data)).length;
    const reviewHeader = review ? overhead('review.json') + jsonBytes({...review, items: []}) : 0;
    let entries = [];
    let items = notes;
    let bytes = END_BYTES;
    if (notes.length) {
        bytes += reviewHeader + jsonBytes(notes) - 2;
    }

    function finishPart() {
        if (items.length) {
            const blob = new Blob([JSON.stringify({...review, items})], {type: 'application/json'});
            entries.push({name: 'review.json', blob});
        }
        if (entries.length) {
            parts.push(entries);
        }
        entries = [];
        items = [];
        bytes = END_BYTES;
    }

    for (const {metadata, wav} of selection) {
        const json = new Blob([JSON.stringify(metadata)], {type: 'application/json'});
        const size = wav.size + json.size + overhead(metadata.wavName) + overhead(metadata.jsonName);
        const marks = linked.get(metadata.recordingId?.toLowerCase()) ?? [];
        const markBytes = marks.length ? jsonBytes(marks) - 2 : 0;
        const count = entries.length + 2 + Number(!!(items.length || marks.length));
        const extra = count >= COUNT_SENTINEL ? ZIP64_BYTES : 0;
        const prefix = items.length ? 1 : reviewHeader;
        if (bytes + size + extra + (marks.length ? prefix + markBytes : 0) > partBytes && (entries.length || items.length)) {
            finishPart();
        }
        if (marks.length) {
            bytes += (items.length ? 1 : reviewHeader) + markBytes;
            items.push(...marks);
        }
        entries.push({name: metadata.wavName, blob: wav}, {name: metadata.jsonName, blob: json});
        bytes += size;
    }
    finishPart();
    return parts;
}

export async function createZip(entries) {
    if (!entries.length) {
        throw new Error('A commentary ZIP cannot be empty.');
    }
    const seen = new Set();
    let totalSize = 0;
    const inputs = entries.map(({name, blob}) => {
        if (typeof name !== 'string' || !(blob instanceof Blob)) {
            throw new Error('A commentary ZIP requires named WAV and JSON files.');
        }
        const nameBytes = encoder.encode(name);
        if (decoder.decode(nameBytes) !== name) {
            throw new Error('This filename cannot be encoded in UTF-8.');
        }
        checkName(name, nameBytes, seen);
        totalSize += blob.size;
        checkSize(name, blob.size, totalSize);
        return {nameBytes, blob};
    });

    // Keep the WAVs as Blob parts. Only checksums and the small ZIP records are built in JavaScript.
    const parts = [];
    const directory = [];
    let offset = 0;
    let directoryBytes = 0;
    for (const entry of inputs) {
        const crc = await blobCrc(entry.blob);
        const local = putLocalHeader(entry, crc);
        const central = putCentralHeader(entry, crc, offset);
        parts.push(local, entry.blob);
        directory.push(central);
        offset += local.length + entry.blob.size;
        directoryBytes += central.length;
    }
    // Only the entry count needs ZIP64. Sizes and offsets fit in the classic fields.
    const count = Math.min(inputs.length, COUNT_SENTINEL);
    if (count === COUNT_SENTINEL) {
        const footer = new DataView(new ArrayBuffer(ZIP64_BYTES));
        footer.setUint32(0, ZIP64_END, true);
        footer.setBigUint64(4, 44n, true);
        footer.setUint16(12, 45, true);
        footer.setUint16(14, 45, true);
        footer.setBigUint64(24, BigInt(inputs.length), true);
        footer.setBigUint64(32, BigInt(inputs.length), true);
        footer.setBigUint64(40, BigInt(directoryBytes), true);
        footer.setBigUint64(48, BigInt(offset), true);
        footer.setUint32(56, ZIP64_LOCATOR, true);
        footer.setBigUint64(64, BigInt(offset + directoryBytes), true);
        footer.setUint32(72, 1, true);
        directory.push(footer.buffer);
    }
    const end = new DataView(new ArrayBuffer(END_BYTES));
    end.setUint32(0, END_SIGNATURE, true);
    end.setUint16(8, count, true);
    end.setUint16(10, count, true);
    end.setUint32(12, directoryBytes, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...directory, end.buffer], {type: 'application/zip'});
}

async function readView(file, offset, size) {
    return new DataView(await file.slice(offset, offset + size).arrayBuffer());
}

async function readDirectory(file) {
    if (file.size < END_BYTES || file.size > MAX_BYTES + 64 * 1024 ** 2) {
        throw new Error('This ZIP has an unsupported file size.');
    }
    const tailOffset = Math.max(0, file.size - END_BYTES - 0xffff);
    const tail = await readView(file, tailOffset, file.size - tailOffset);
    for (let offset = tail.byteLength - END_BYTES; offset >= 0; offset--) {
        if (tail.getUint32(offset, true) !== END_SIGNATURE
                || offset + END_BYTES + tail.getUint16(offset + 20, true) !== tail.byteLength) {
            continue;
        }
        let count = tail.getUint16(offset + 10, true);
        const size = tail.getUint32(offset + 12, true);
        const start = tail.getUint32(offset + 16, true);
        const end = tailOffset + offset;
        if (tail.getUint16(offset + 4, true) !== 0 || tail.getUint16(offset + 6, true) !== 0
                || tail.getUint16(offset + 8, true) !== count) {
            throw new Error('This ZIP uses an unsupported directory format.');
        }
        if (count === COUNT_SENTINEL && start + size + ZIP64_BYTES === end) {
            const footer = await readView(file, start + size, ZIP64_BYTES);
            const total = footer.getBigUint64(32, true);
            if (footer.getUint32(0, true) !== ZIP64_END || footer.getBigUint64(4, true) !== 44n
                    || footer.getBigUint64(16, true) !== 0n || footer.getBigUint64(24, true) !== total
                    || total < BigInt(COUNT_SENTINEL) || footer.getBigUint64(40, true) !== BigInt(size)
                    || footer.getBigUint64(48, true) !== BigInt(start) || footer.getUint32(56, true) !== ZIP64_LOCATOR
                    || footer.getUint32(60, true) !== 0 || footer.getBigUint64(64, true) !== BigInt(start + size)
                    || footer.getUint32(72, true) !== 1) {
                throw corruptZip();
            }
            count = Number(total);
        } else if (start + size !== end) {
            throw corruptZip();
        }
        if (!count || size < count * CENTRAL_BYTES || start < count * LOCAL_BYTES) {
            throw corruptZip();
        }
        return {file, count, start, size};
    }
    throw corruptZip();
}

async function readEntries({file, count, start, size: directorySize}) {
    let view;
    let consumed = 0;
    const names = new Set();
    const entries = [];
    let offset = 0;
    let totalSize = 0;
    for (let index = 0; index < count; index++) {
        // Read bounded windows with room for a full name, extra field and comment.
        if (!view || (consumed + view.byteLength < directorySize
                && offset + CENTRAL_BYTES + 3 * 0xffff > view.byteLength)) {
            consumed += offset;
            offset = 0;
            view = await readView(file, start + consumed, Math.min(1024 ** 2, directorySize - consumed));
        }
        if (offset + CENTRAL_BYTES > view.byteLength || view.getUint32(offset, true) !== CENTRAL_SIGNATURE) {
            throw corruptZip();
        }
        const method = view.getUint16(offset + 10, true);
        const flags = view.getUint16(offset + 8, true);
        const allowed = UTF8 | DATA_DESCRIPTOR | (method === DEFLATE ? DEFLATE_OPTIONS : 0);
        if ((method !== STORED && method !== DEFLATE) || (flags & ~allowed)
                || view.getUint16(offset + 6, true) > 20 || view.getUint16(offset + 34, true) !== 0) {
            throw new Error('This ZIP contains an unsupported file format.');
        }
        const creator = view.getUint16(offset + 4, true) >>> 8;
        const attributes = view.getUint32(offset + 38, true);
        const unixType = (creator === 3 || creator === 19) ? (attributes >>> 28) : 0;
        if ((attributes & 0x18) || (unixType !== 0 && unixType !== 8)) {
            throw new Error('A commentary ZIP can only contain regular files.');
        }
        const nameLength = view.getUint16(offset + 28, true);
        const next = offset + CENTRAL_BYTES + nameLength + view.getUint16(offset + 30, true)
            + view.getUint16(offset + 32, true);
        const local = view.getUint32(offset + 42, true);
        const crc = view.getUint32(offset + 16, true);
        const compressed = view.getUint32(offset + 20, true);
        const size = view.getUint32(offset + 24, true);
        if (next > view.byteLength || local >= start || compressed > start - local
                || (method === STORED && compressed !== size)) {
            throw corruptZip();
        }
        const nameBytes = new Uint8Array(view.buffer, offset + CENTRAL_BYTES, nameLength);
        if (!(flags & UTF8) && nameBytes.some(byte => byte >= 128)) {
            throw new Error('This ZIP contains a filename with an unsupported encoding.');
        }
        let name;
        try {
            name = decoder.decode(nameBytes);
        } catch {
            throw new Error('This ZIP contains an invalid UTF-8 filename.');
        }
        checkName(name, nameBytes, names);
        totalSize += size;
        checkSize(name, size, totalSize);
        entries.push({name, nameBytes, method, flags, local, compressed, size, crc});
        offset = next;
    }
    if (consumed + offset !== directorySize) {
        throw corruptZip();
    }
    return entries;
}

async function readLocalHeader(file, entry, nextOffset) {
    if (entry.local + LOCAL_BYTES > nextOffset) {
        throw corruptZip();
    }
    const header = await readView(file, entry.local, LOCAL_BYTES);
    if (header.getUint32(0, true) !== LOCAL_SIGNATURE || header.getUint16(4, true) > 20
            || header.getUint16(6, true) !== entry.flags || header.getUint16(8, true) !== entry.method
            || header.getUint16(26, true) !== entry.nameBytes.length) {
        throw corruptZip();
    }
    const nameStart = entry.local + LOCAL_BYTES;
    const start = nameStart + entry.nameBytes.length + header.getUint16(28, true);
    const end = start + entry.compressed;
    const descriptor = entry.flags & DATA_DESCRIPTOR;
    const trailerLength = nextOffset - end;
    if (descriptor ? (trailerLength !== 12 && trailerLength !== 16) : trailerLength !== 0) {
        throw corruptZip();
    }
    const name = new Uint8Array(await file.slice(nameStart, nameStart + entry.nameBytes.length).arrayBuffer());
    if (name.some((byte, index) => byte !== entry.nameBytes[index])) {
        throw corruptZip();
    }

    // Java's streaming ZIP writer puts CRC and sizes in a descriptor after the compressed data.
    const values = [entry.crc, entry.compressed, entry.size];
    if (values.some((value, index) => {
        const localValue = header.getUint32(14 + 4 * index, true);
        return localValue !== value && !(descriptor && localValue === 0);
    })) {
        throw corruptZip();
    }
    if (descriptor) {
        const trailer = await readView(file, end, trailerLength);
        const prefix = trailerLength - 12;
        if ((prefix && trailer.getUint32(0, true) !== DESCRIPTOR_SIGNATURE)
                || values.some((value, index) => trailer.getUint32(prefix + 4 * index, true) !== value)) {
            throw corruptZip();
        }
    }
    return start;
}

async function inflateEntry(blob, entry, type) {
    let decompressor;
    try {
        decompressor = new DecompressionStream('deflate-raw');
    } catch {
        throw new Error('This browser cannot open compressed ZIP files.');
    }
    // Bound the input given to the browser inflater per pull, even for highly compressible data.
    let offset = 0;
    const source = new ReadableStream({
        async pull(controller) {
            if (offset === blob.size) {
                controller.close();
                return;
            }
            const end = Math.min(blob.size, offset + 16 * 1024);
            controller.enqueue(new Uint8Array(await blob.slice(offset, end).arrayBuffer()));
            offset = end;
        }
    });
    let bytes = 0;
    let crc = -1;
    const verified = source.pipeThrough(decompressor).pipeThrough(new TransformStream({
        transform(chunk, controller) {
            bytes += chunk.length;
            if (bytes > entry.size) {
                throw corruptZip();
            }
            crc = updateCrc(crc, chunk);
            controller.enqueue(chunk);
        },
        flush() {
            if (bytes !== entry.size || ((crc ^ -1) >>> 0) !== entry.crc) {
                throw corruptZip();
            }
        }
    }));
    try {
        return await new Response(verified, {headers: {'Content-Type': type}}).blob();
    } catch {
        throw corruptZip();
    }
}

export async function readZip(file) {
    const directory = await readDirectory(file);
    const entries = await readEntries(directory);
    const localOrder = [...entries].sort((left, right) => left.local - right.local);
    if (localOrder[0].local !== 0) {
        throw corruptZip();
    }
    // Validate the whole layout before extracting any entry. Each local record must end at the next.
    for (let index = 0; index < localOrder.length; index++) {
        const entry = localOrder[index];
        const next = localOrder[index + 1]?.local ?? directory.start;
        entry.start = await readLocalHeader(file, entry, next);
    }
    const result = [];
    for (const entry of entries) {
        const type = entry.name.toLowerCase().endsWith('.wav') ? 'audio/wav' : 'application/json';
        let blob = file.slice(entry.start, entry.start + entry.compressed, type);
        if (entry.method === DEFLATE) {
            blob = await inflateEntry(blob, entry, type);
        } else if (await blobCrc(blob) !== entry.crc) {
            throw corruptZip();
        }
        result.push({name: entry.name, blob});
    }
    return result;
}
