export const WISPR_SAMPLE_RATE = 16_000;

/**
 * Checks whether a buffer begins with a valid RIFF/WAVE header (min 44 bytes).
 */
export function isWavBuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 44) return false;
  return (
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  );
}

/**
 * Clamps normalized [-1, 1] float samples to signed 16-bit PCM.
 */
export function pcmFloat32ToInt16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return pcm;
}

/**
 * Encodes mono PCM samples into a 16-bit RIFF/WAVE binary buffer.
 */
export function encodePcm16ToWav(
  samples: Float32Array | Int16Array,
  sampleRate = WISPR_SAMPLE_RATE
): Uint8Array {
  const pcm = samples instanceof Int16Array ? samples : pcmFloat32ToInt16(samples);
  const dataByteLength = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk length
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate = sampleRate * channels * bytesPerSample
  view.setUint16(32, 2, true); // block align = channels * bytesPerSample
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(offset, pcm[i], true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function mixChannelsToMono(audioBuffer: AudioBuffer): Float32Array {
  const { numberOfChannels, length } = audioBuffer;
  if (numberOfChannels === 1) {
    return audioBuffer.getChannelData(0);
  }
  const mono = new Float32Array(length);
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const channelData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += channelData[i] / numberOfChannels;
    }
  }
  return mono;
}

/**
 * Decodes browser audio (webm, mp3, ogg, wav, m4a) and resamples to 16 kHz mono WAV
 * as required by the Wispr Flow Voice Interface API.
 */
export async function blobTo16kHzWav(blob: Blob): Promise<Blob> {
  if (typeof window === 'undefined') {
    throw new Error('Audio resampling requires a browser AudioContext');
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  if (!AudioCtx || !OfflineCtx) {
    throw new Error('Web Audio API is not supported in this browser');
  }

  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const monoSamples = mixChannelsToMono(decoded);

    let samples16k: Float32Array;
    if (decoded.sampleRate === WISPR_SAMPLE_RATE) {
      samples16k = monoSamples;
    } else {
      const targetFrames = Math.max(1, Math.ceil(decoded.duration * WISPR_SAMPLE_RATE));
      const offline = new OfflineCtx(1, targetFrames, WISPR_SAMPLE_RATE);
      const srcBuffer = offline.createBuffer(1, monoSamples.length, decoded.sampleRate);
      srcBuffer.copyToChannel(new Float32Array(monoSamples), 0);
      const source = offline.createBufferSource();
      source.buffer = srcBuffer;
      source.connect(offline.destination);
      source.start(0);
      const rendered = await offline.startRendering();
      samples16k = rendered.getChannelData(0);
    }

    const wavBytes = encodePcm16ToWav(samples16k, WISPR_SAMPLE_RATE);
    const out = new Uint8Array(wavBytes.byteLength);
    out.set(wavBytes);
    return new Blob([out], { type: 'audio/wav' });
  } finally {
    await ctx.close().catch(() => undefined);
  }
}
