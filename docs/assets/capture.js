// Import with the editor so the worklet can start after the device goes offline.
export const captureSource = String.raw`
class VideoCommentaryMicrophone extends AudioWorkletProcessor {
    constructor() {
        super();
        this.framesPerChunk = Math.min(sampleRate * 2, Math.floor(1024 * 1024 / 3));
        this.pcm = new Uint8Array(this.framesPerChunk * 3);
        this.frameCount = 0;
        this.peak = 0;
        this.nextMeterFrame = 0;
        this.recordedFrames = 0;
        this.port.onmessage = ({data}) => {
            this.capturing = Boolean(data.mapping);
            this.mapping = data.mapping;
            if (!this.capturing) {
                this.flush();
                this.peak = 0;
            }
            if (data.ack) {
                this.port.postMessage({ack: data.ack});
            }
        };
    }

    flush() {
        if (this.frameCount === 0) {
            return;
        }
        const bytes = this.pcm.slice(0, this.frameCount * 3).buffer;
        this.port.postMessage({bytes}, [bytes]);
        this.frameCount = 0;
    }

    process(inputs) {
        const samples = inputs[0]?.[0];
        if (!samples?.length || !this.capturing) {
            return true;
        }
        // Anchor the first sample after a video change, even within a PCM chunk.
        if (this.mapping) {
            this.port.postMessage({anchor: {audioFrame: this.recordedFrames, ...this.mapping}});
            this.mapping = null;
        }
        for (let i = 0; i < samples.length; ++i) {
            const sample = samples[i];
            this.peak = Math.max(this.peak, Math.abs(sample));
            const scaled = Math.round(Math.max(-1, Math.min(1, sample)) * 8388608);
            const pcm = Math.min(8388607, scaled);
            const offset = this.frameCount * 3;
            this.pcm[offset] = pcm & 255;
            this.pcm[offset + 1] = (pcm >> 8) & 255;
            this.pcm[offset + 2] = (pcm >> 16) & 255;
            if (++this.frameCount === this.framesPerChunk) {
                this.flush();
            }
        }
        this.recordedFrames += samples.length;
        if (currentFrame >= this.nextMeterFrame) {
            this.port.postMessage({peak: this.peak, frames: this.recordedFrames});
            this.peak = 0;
            this.nextMeterFrame = currentFrame + sampleRate / 20;
        }
        return true;
    }
}

registerProcessor("video-commentary-microphone", VideoCommentaryMicrophone);
`;
