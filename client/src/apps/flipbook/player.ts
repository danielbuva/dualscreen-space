import type { PpmParser } from "flipnote.js/PpmParser";
import { getAudioContext, getVolume, onVolume } from "../../os/sound";
import { FlipbookError } from "./api/types";
import { pageLoader } from "./pageLoaders";

const loadDecoder = pageLoader(() => import("flipnote.js/PpmParser"));

/**
 * Plays one Flipnote Studio (.ppm) animation onto a 256×192 screen.
 *
 * Decoding is flipnote.js's PPM parser (MIT), loaded only when the first
 * animation opens. Frames are drawn at the file's own frame rate; when the
 * animation has sound, frame timing follows the audio clock so picture and
 * sound stay locked together, including after seeking and looping.
 *
 * Nothing is kept after `dispose`: the file bytes, decoded audio and frame
 * buffers are dropped and the audio graph is disconnected.
 */
export class FlipnotePlayer {
  readonly frameCount: number;
  readonly framerate: number;
  loop: boolean;
  #parser: PpmParser;
  #frame = 0;
  #drawn = -1;
  #playing = false;
  /** Seconds of animation time at `#startClock`. */
  #startTime = 0;
  #startClock = 0;
  #pixels: Uint32Array<ArrayBuffer>;
  #palette = new Uint32Array(16);
  #image: ImageData;
  #pcm?: AudioBuffer | null;
  #source?: AudioBufferSourceNode;
  #gain?: GainNode;
  #unsubscribeVolume?: () => void;
  #ended = false;

  private constructor(parser: PpmParser) {
    this.#parser = parser;
    this.frameCount = parser.frameCount;
    this.framerate = parser.framerate;
    this.loop = parser.meta.loop;
    this.#pixels = new Uint32Array(parser.imageWidth * parser.imageHeight);
    this.#image = new ImageData(new Uint8ClampedArray(this.#pixels.buffer), parser.imageWidth, parser.imageHeight);
  }

  static warm = loadDecoder.warm;

  static async open(buffer: ArrayBuffer) {
    const { PpmParser } = await loadDecoder().catch(() => {
      // The decoder didn't download, which Retry can fix: it doesn't mean the file is bad.
      throw new FlipbookError("unreachable");
    });
    if (!PpmParser.matchBuffer(buffer)) throw new Error("not a ppm");
    const parser = new PpmParser(buffer);
    if (!(parser.frameCount > 0) || !(parser.framerate > 0)) throw new Error("empty ppm");
    return new FlipnotePlayer(parser);
  }

  get playing() {
    return this.#playing;
  }

  get frame() {
    return this.#frame;
  }

  get ended() {
    return this.#ended;
  }

  get duration() {
    return this.frameCount / this.framerate;
  }

  get hasAudio() {
    return this.#parser.audioTracks.some((track) => this.#parser.hasAudioTrack(track));
  }

  #clock() {
    const audio = this.#source && getAudioContext();
    return audio ? audio.currentTime : performance.now() / 1000;
  }

  /** Decode the mixed soundtrack once, at the console's output rate. */
  #audioBuffer(): AudioBuffer | null {
    if (this.#pcm !== undefined) return this.#pcm;
    const context = getAudioContext();
    if (!context || !this.hasAudio) return this.#pcm = null;
    try {
      const pcm = this.#parser.getAudioMasterPcm(context.sampleRate);
      if (!pcm.length) return this.#pcm = null;
      const buffer = context.createBuffer(1, pcm.length, context.sampleRate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768;
      this.#pcm = buffer;
    } catch {
      this.#pcm = null;
    }
    return this.#pcm;
  }

  #startAudio(at: number) {
    this.#stopAudio();
    const context = getAudioContext();
    const buffer = this.#audioBuffer();
    if (!context || !buffer || context.state !== "running" || at >= buffer.duration) return;
    if (!this.#gain) {
      this.#gain = context.createGain();
      this.#gain.gain.value = getVolume();
      this.#gain.connect(context.destination);
      this.#unsubscribeVolume = onVolume((volume) => {
        if (this.#gain) this.#gain.gain.value = volume;
      });
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.#gain);
    source.start(0, at);
    this.#source = source;
  }

  #stopAudio() {
    if (!this.#source) return;
    try {
      this.#source.stop();
    } catch { /* Already stopped. */ }
    this.#source.disconnect();
    this.#source = undefined;
  }

  play() {
    if (this.#playing) return;
    if (this.#frame >= this.frameCount - 1 && !this.loop) this.#frame = 0;
    this.#ended = false;
    this.#playing = true;
    this.#startTime = this.#frame / this.framerate;
    this.#startAudio(this.#startTime);
    this.#startClock = this.#clock();
  }

  pause() {
    if (!this.#playing) return;
    this.#playing = false;
    this.#stopAudio();
  }

  toggle() {
    if (this.#playing) this.pause();
    else this.play();
  }

  seek(frame: number) {
    const target = Math.max(0, Math.min(this.frameCount - 1, Math.round(frame)));
    this.#frame = target;
    this.#ended = false;
    if (this.#playing) {
      this.#startTime = target / this.framerate;
      this.#startAudio(this.#startTime);
      this.#startClock = this.#clock();
    }
  }

  /** Advance with the clock. Returns true when the visible frame changed. */
  tick() {
    if (this.#playing) {
      const elapsed = this.#startTime + this.#clock() - this.#startClock;
      let frame = Math.floor(elapsed * this.framerate + 1e-6);
      if (frame >= this.frameCount) {
        if (this.loop) {
          frame %= this.frameCount;
          this.#startTime = frame / this.framerate;
          this.#startAudio(this.#startTime);
          this.#startClock = this.#clock();
        } else {
          frame = this.frameCount - 1;
          this.#playing = false;
          this.#ended = true;
          this.#stopAudio();
        }
      }
      this.#frame = frame;
    }
    return this.#frame !== this.#drawn;
  }

  /** Draw the current frame at the top-left of `c` (256×192 for this format). */
  draw(c: CanvasRenderingContext2D, x = 0, y = 0) {
    if (this.#frame !== this.#drawn) {
      this.#parser.getFramePixelsRgba(this.#frame, this.#pixels, this.#palette);
      this.#drawn = this.#frame;
    }
    c.putImageData(this.#image, x, y);
  }

  /** The poster frame chosen by the creator. */
  get thumbFrame() {
    return Math.max(0, Math.min(this.frameCount - 1, this.#parser.thumbFrameIndex));
  }

  dispose() {
    this.pause();
    this.#gain?.disconnect();
    this.#gain = undefined;
    this.#unsubscribeVolume?.();
    this.#unsubscribeVolume = undefined;
    this.#pcm = null;
  }
}
