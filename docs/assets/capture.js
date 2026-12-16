// Import with the editor so the worklet can start after the device goes offline.
export const captureSource = String.raw`
class VideoCommentaryMicrophone extends AudioWorkletProcessor {
    constructor({processorOptions}) {
        super();
        this.requireStereo = processorOptions.requireStereo;
        this.pcm = new Uint8Array(1024 * 1024);
        this.channels = 0;
        this.frameCount = 0;
        this.peaks = [0, 0];
        this.nextMeterFrame = 0;
        this.recordedFrames = 0;
        this.port.onmessage = ({data}) => {
            this.capturing = Boolean(data.mapping);
            this.mapping = data.mapping;
            if (!this.capturing) {
                this.flush();
                this.peaks.fill(0);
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
        const bytes = this.pcm.slice(0, this.frameCount * this.stride).buffer;
        this.port.postMessage({bytes}, [bytes]);
        this.frameCount = 0;
    }

    process(inputs) {
        const input = inputs[0];
        if (!input[0]?.length || !this.capturing || this.interrupted) {
            return true;
        }
        // Use the rendered input width, even when the browser omits or ignores channelCount.
        if (!this.channels) {
            this.channels = input.length;
            if (this.requireStereo && this.channels !== 2) {
                this.interrupted = true;
                this.port.postMessage({unavailable: true});
                return true;
            }
            this.stride = this.channels * 3;
            this.framesPerChunk = Math.min(sampleRate * 2, Math.floor(this.pcm.length / this.stride));
            this.port.postMessage({channels: this.channels});
        } else if (input.length !== this.channels) {
            this.interrupted = true;
            this.port.postMessage({channelChange: true});
            return true;
        }
        // Anchor the first sample after a video change, even within a PCM chunk.
        if (this.mapping) {
            this.port.postMessage({anchor: {audioFrame: this.recordedFrames, ...this.mapping}});
            this.mapping = null;
        }
        for (let i = 0; i < input[0].length; ++i) {
            let offset = this.frameCount * this.stride;
            for (let c = 0; c < this.channels; ++c) {
                const sample = input[c][i];
                this.peaks[c] = Math.max(this.peaks[c], Math.abs(sample));
                const scaled = Math.round(Math.max(-1, Math.min(1, sample)) * 8388608);
                const pcm = Math.min(8388607, scaled);
                this.pcm[offset++] = pcm & 255;
                this.pcm[offset++] = (pcm >> 8) & 255;
                this.pcm[offset++] = (pcm >> 16) & 255;
            }
            if (++this.frameCount === this.framesPerChunk) {
                this.flush();
            }
        }
        this.recordedFrames += input[0].length;
        if (currentFrame >= this.nextMeterFrame) {
            this.port.postMessage({peaks: this.peaks, frames: this.recordedFrames});
            this.peaks.fill(0);
            this.nextMeterFrame = currentFrame + sampleRate / 20;
        }
        return true;
    }
}

registerProcessor("video-commentary-microphone", VideoCommentaryMicrophone);
`;
