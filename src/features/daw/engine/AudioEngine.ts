import type * as ToneNS from "tone";
import { loadWithFallback } from "@/features/storage/gateway";
import {
  arrangementDuration,
  clampToSource,
  clipPlaybackAt,
  isValidClip,
  type Clip,
} from "./clips";
import { computePeaks, type Peaks } from "./peaks";
import {
  DEFAULT_BPM,
  DEFAULT_TIME_SIGNATURE,
  isValidBpm,
  isValidTimeSignature,
  type TimeSignature,
} from "./timing";

/**
 * The DAW audio engine: transport, tempo, time signature and multitrack clip playback on
 * Tone.js. Framework free; React talks to it through hooks/useAudioEngine.ts.
 *
 * Timing model: Tone's Transport is the clock (tempo, loop, position). Each clip is a
 * Transport event that starts a one-shot buffer source at the event's audio-clock time, so
 * clip heads are sample accurate. When the transport (re)starts somewhere inside a clip
 * (play, seek, loop wrap) the clip is started mid-way at the right source offset.
 */

export type ToneModule = typeof ToneNS;
export type TransportStatus = "stopped" | "playing" | "paused";

export interface LoopRegion {
  start: number;
  end: number;
}

export interface EngineState {
  status: TransportStatus;
  bpm: number;
  timeSignature: TimeSignature;
  /** Loop region when looping is on, else null. */
  loop: LoopRegion | null;
  /** End of the last clip, in seconds. */
  duration: number;
}

/** Channel strip settings. `volume` is linear gain 0..1, `pan` is -1..1. */
export interface TrackMix {
  volume: number;
  pan: number;
  muted: boolean;
  solo: boolean;
}

export const DEFAULT_TRACK_MIX: TrackMix = { volume: 0.8, pan: 0, muted: false, solo: false };

/** Short fade when a source starts mid-clip or is cut, to avoid clicks. */
const DECLICK_SECONDS = 0.004;

interface EngineTrack {
  channel: ToneNS.Channel;
  clips: Clip[];
  mix: TrackMix;
  /** Transport event id per clip id. */
  events: Map<string, number>;
}

type Listener = () => void;

export class AudioEngine {
  private readonly transport: ReturnType<ToneModule["getTransport"]>;
  private readonly master: ToneNS.Volume;
  private readonly tracks = new Map<string, EngineTrack>();
  private readonly buffers = new Map<string, ToneNS.ToneAudioBuffer>();
  private readonly loading = new Map<string, Promise<number>>();
  private readonly peaks = new Map<string, Peaks>();
  /** Sources released while still loading: discarded when the load finishes. */
  private readonly released = new Set<string>();
  /** Sounding (or scheduled) sources and the track they play on. */
  private readonly active = new Map<ToneNS.ToneBufferSource, EngineTrack>();
  /** Clips already started since the last transport (re)start; guards against double starts. */
  private startedThisRun = new Set<string>();
  private endEvent: number | null = null;
  /**
   * Audio time of the last transport start/halt. Tone emits start/stop/pause before it has
   * processed the ticks leading up to that moment; events from those stale ticks are
   * ignored so they cannot start sources nothing will stop.
   */
  private runFrom = 0;
  /** Set when playback paused at the end of the arrangement; the next play rewinds. */
  private atEnd = false;
  /** A seek the transport has not reached yet (Tone applies it on the next tick). */
  private pendingSeek: { until: number; seconds: number } | null = null;
  private state: EngineState;
  private readonly listeners = new Set<Listener>();
  private disposed = false;

  constructor(private readonly Tone: ToneModule) {
    this.transport = Tone.getTransport();
    this.master = new Tone.Volume(Tone.gainToDb(0.8)).toDestination();

    this.state = {
      status: "stopped",
      bpm: DEFAULT_BPM,
      timeSignature: { ...DEFAULT_TIME_SIGNATURE },
      loop: null,
      duration: 0,
    };
    this.transport.stop();
    this.transport.cancel(0);
    this.transport.loop = false;
    this.transport.bpm.value = DEFAULT_BPM;
    this.transport.timeSignature = [DEFAULT_TIME_SIGNATURE.numerator, DEFAULT_TIME_SIGNATURE.denominator];

    this.transport.on("start", this.handleStart);
    this.transport.on("loopStart", this.handleStart);
    this.transport.on("stop", this.handleHalt);
    this.transport.on("pause", this.handleHalt);
    this.transport.on("loopEnd", this.handleHalt);
  }

  // ---------------------------------------------------------------- state / subscription

  /** Immutable snapshot; a new object after every change (useSyncExternalStore friendly). */
  getState = (): EngineState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private setState(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Current playback position in seconds, as heard (not including lookahead). */
  getPosition(): number {
    if (this.transport.state !== "started") return this.transport.seconds;
    const now = this.Tone.immediate();
    if (this.pendingSeek) {
      if (now < this.pendingSeek.until) return this.pendingSeek.seconds;
      this.pendingSeek = null;
    }
    return Math.max(0, this.transport.getSecondsAtTime(now));
  }

  // ---------------------------------------------------------------- transport

  /** Unlocks the AudioContext. Must run inside a user gesture the first time. */
  async resume(): Promise<void> {
    await this.Tone.start();
  }

  async play(): Promise<void> {
    if (this.disposed || this.state.status === "playing") return;
    await this.resume();
    if (this.disposed) return;
    const { duration, loop } = this.state;
    // Compare with a tick of tolerance: the paused position is float-accumulated.
    if (!loop && duration > 0 && (this.atEnd || this.transport.seconds >= duration - this.tickSeconds())) {
      this.transport.ticks = 0;
    }
    this.atEnd = false;
    this.transport.start();
    this.setState({ status: "playing" });
  }

  pause(): void {
    if (this.state.status !== "playing") return;
    this.transport.pause();
    this.setState({ status: "paused" });
  }

  /** Stops and returns to the start. */
  stop(): void {
    this.transport.stop();
    this.transport.ticks = 0;
    this.atEnd = false;
    this.pendingSeek = null;
    if (this.state.status !== "stopped") this.setState({ status: "stopped" });
  }

  seek(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    const target = Math.max(0, seconds);
    this.atEnd = false;
    if (this.transport.state === "started") {
      this.pendingSeek = { until: this.Tone.now() + this.tickSeconds(), seconds: target };
    }
    // Whole ticks keep clip events on the grid they were scheduled on. While running, Tone
    // emits stop+start around the jump, which resyncs sources.
    this.transport.ticks = Math.round(this.transport.toTicks(target));
  }

  private tickSeconds(): number {
    return 60 / this.transport.bpm.value / this.transport.PPQ;
  }

  setTempo(bpm: number): void {
    if (!isValidBpm(bpm) || bpm === this.state.bpm) return;
    // Transport events and loop points live in ticks; audio clips live in seconds. Keep the
    // audio where it is: remember the position, change tempo, re-place everything.
    const position = this.transport.seconds;
    this.transport.bpm.value = bpm;
    this.state = { ...this.state, bpm };
    this.applyLoop(this.state.loop);
    this.rescheduleAll();
    this.seek(position);
    this.setState({});
  }

  setTimeSignature(sig: TimeSignature): void {
    if (!isValidTimeSignature(sig)) return;
    this.transport.timeSignature = [sig.numerator, sig.denominator];
    this.setState({ timeSignature: { ...sig } });
  }

  /** Turns looping on for `region`, or off with null. */
  setLoop(region: LoopRegion | null): void {
    if (region && !(region.end > region.start && region.start >= 0)) return;
    this.applyLoop(region);
    this.state = { ...this.state, loop: region ? { ...region } : null };
    this.scheduleEnd();
    this.setState({});
  }

  private applyLoop(region: LoopRegion | null) {
    if (region) {
      this.transport.setLoopPoints(region.start, region.end);
      this.transport.loop = true;
    } else {
      this.transport.loop = false;
    }
  }

  // ---------------------------------------------------------------- sources

  /** Fetches and decodes an audio file once per `sourceId`. Resolves to its duration. */
  loadSource(sourceId: string, url: string): Promise<number> {
    const cached = this.buffers.get(sourceId);
    if (cached) return Promise.resolve(cached.duration);
    const pending = this.loading.get(sourceId);
    if (pending) {
      this.released.delete(sourceId); // wanted again
      return pending;
    }

    const buffer = new this.Tone.ToneAudioBuffer();
    // IPFS: configured gateway first, public fallbacks after it (#27).
    const promise = loadWithFallback(url, (u) => buffer.load(u))
      .then(() => {
        if (this.disposed || this.released.delete(sourceId)) {
          buffer.dispose();
          return 0;
        }
        this.buffers.set(sourceId, buffer);
        // Clips of this source that should already be sounding start now, mid-clip.
        this.whileRunning((now, position) =>
          this.startUnderway(now, position, (_, clip) => clip.sourceId === sourceId)
        );
        return buffer.duration;
      })
      .finally(() => this.loading.delete(sourceId));
    this.loading.set(sourceId, promise);
    return promise;
  }

  hasSource(sourceId: string): boolean {
    return this.buffers.has(sourceId);
  }

  /**
   * Frees a decoded source and its peaks. Ignored while any clip still plays it; a load in
   * flight is dropped when it finishes.
   */
  releaseSource(sourceId: string): void {
    for (const track of this.tracks.values()) {
      if (track.clips.some((c) => c.sourceId === sourceId)) return;
    }
    this.buffers.get(sourceId)?.dispose();
    this.buffers.delete(sourceId);
    this.peaks.delete(sourceId);
    if (this.loading.has(sourceId)) this.released.add(sourceId);
  }

  /** Length of a loaded source in seconds (0 if not loaded). */
  getSourceDuration(sourceId: string): number {
    return this.buffers.get(sourceId)?.duration ?? 0;
  }

  /** Waveform peaks of a loaded source, computed on first request and cached. */
  getPeaks(sourceId: string): Peaks | null {
    const cached = this.peaks.get(sourceId);
    if (cached) return cached;
    const buffer = this.buffers.get(sourceId);
    if (!buffer) return null;
    const channels: Float32Array[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
    const peaks = computePeaks(channels, buffer.sampleRate);
    this.peaks.set(sourceId, peaks);
    return peaks;
  }

  // ---------------------------------------------------------------- tracks

  private ensureTrack(trackId: string): EngineTrack {
    let track = this.tracks.get(trackId);
    if (!track) {
      const channel = new this.Tone.Channel({
        volume: this.Tone.gainToDb(DEFAULT_TRACK_MIX.volume),
        pan: DEFAULT_TRACK_MIX.pan,
      }).connect(this.master);
      track = { channel, clips: [], mix: { ...DEFAULT_TRACK_MIX }, events: new Map() };
      this.tracks.set(trackId, track);
    }
    return track;
  }

  setTrackMix(trackId: string, mix: Partial<TrackMix>): void {
    const track = this.ensureTrack(trackId);
    const next = { ...track.mix, ...mix };
    next.volume = clamp(next.volume, 0, 1);
    next.pan = clamp(next.pan, -1, 1);
    track.mix = next;
    // Mute is applied through volume, never Channel.mute: Tone treats -Infinity dB as
    // "muted", so a fader at 0 plus `mute = false` would restore the old level.
    track.channel.volume.value =
      next.muted || next.volume <= 0 ? -Infinity : this.Tone.gainToDb(next.volume);
    track.channel.pan.value = next.pan;
    track.channel.solo = next.solo;
  }

  setMasterVolume(volume: number): void {
    this.master.volume.value = this.Tone.gainToDb(clamp(volume, 0, 1));
  }

  /** Replaces a track's clips. Invalid clips are dropped. */
  setClips(trackId: string, clips: Clip[]): void {
    const track = this.ensureTrack(trackId);
    this.clearTrackEvents(track);
    track.clips.forEach((clip) => this.startedThisRun.delete(clip.id));
    track.clips = clips.filter(isValidClip).map((c) => ({ ...c }));
    this.scheduleTrack(track);
    this.whileRunning((now, position) => {
      this.stopSources(now, track);
      this.startUnderway(now, position, (t) => t === track);
    });
    this.afterArrangementChange();
  }

  removeTrack(trackId: string): void {
    const track = this.tracks.get(trackId);
    if (!track) return;
    this.clearTrackEvents(track);
    track.clips = [];
    this.stopSources(this.Tone.immediate(), track);
    track.channel.solo = false;
    // Let the declick fade finish before tearing down the strip (sources dispose on end).
    setTimeout(() => track.channel.dispose(), 100);
    this.tracks.delete(trackId);
    this.afterArrangementChange();
  }

  private afterArrangementChange() {
    this.atEnd = false;
    this.scheduleEnd();
    const duration = arrangementDuration([...this.tracks.values()].flatMap((t) => t.clips));
    if (duration !== this.state.duration) this.setState({ duration });
  }

  // ---------------------------------------------------------------- scheduling

  private scheduleTrack(track: EngineTrack) {
    for (const clip of track.clips) {
      const id = this.transport.schedule((time) => {
        if (this.isStale(time) || this.startedThisRun.has(clip.id)) return;
        this.startClip(track, clip, time, clip.offset, clip.duration, false);
      }, clip.start);
      track.events.set(clip.id, id);
    }
  }

  private clearTrackEvents(track: EngineTrack) {
    track.events.forEach((id) => this.transport.clear(id));
    track.events.clear();
  }

  private rescheduleAll() {
    this.tracks.forEach((track) => {
      this.clearTrackEvents(track);
      this.scheduleTrack(track);
    });
    this.scheduleEnd();
  }

  /** Without a loop, playback pauses at the end of the arrangement. */
  private scheduleEnd() {
    if (this.endEvent !== null) this.transport.clear(this.endEvent);
    this.endEvent = null;
    const duration = arrangementDuration([...this.tracks.values()].flatMap((t) => t.clips));
    if (this.state.loop || duration <= 0) return;
    this.endEvent = this.transport.schedule((time) => {
      if (this.transport.loop || this.isStale(time)) return;
      this.atEnd = true;
      this.transport.pause(time);
      this.Tone.getDraw().schedule(() => {
        if (this.state.status === "playing") this.setState({ status: "paused" });
      }, time);
    }, duration);
  }

  /** Transport (re)started at `position` (play, seek, loop wrap): start clips already underway. */
  private handleStart = (time: number, position: number) => {
    this.runFrom = time;
    this.startedThisRun = new Set();
    this.startUnderway(time, position);
  };

  private handleHalt = (time: number) => {
    this.runFrom = time;
    this.stopSources(time);
    this.startedThisRun = new Set();
  };

  /**
   * Starts every clip (matching `filter`) that is underway at `position`, or begins within
   * one tick of it: Transport events fire on whole ticks, so a restart that lands just
   * before a clip head would otherwise miss that clip's event.
   */
  private startUnderway(
    time: number,
    position: number,
    filter: (track: EngineTrack, clip: Clip) => boolean = () => true
  ) {
    const lookahead = this.tickSeconds();
    this.tracks.forEach((track) => {
      for (const clip of track.clips) {
        if (!filter(track, clip)) continue;
        if (this.startedThisRun.has(clip.id)) continue;
        const plan = clipPlaybackAt(clip, position, lookahead);
        if (!plan) continue;
        this.startClip(track, clip, time + plan.delay, plan.offset, plan.duration, plan.midClip);
      }
    });
  }

  private isStale(time: number): boolean {
    return time < this.runFrom - 1e-9;
  }

  private stopSources(time: number, track?: EngineTrack) {
    // Floor at "now without lookahead": loop and end events arrive with their tick time.
    const at = Math.max(time, this.Tone.immediate());
    this.active.forEach((owner, source) => {
      if (!track || owner === track) source.stop(at);
    });
  }

  /** Runs `fn` with the current audio time and transport position, only while playing. */
  private whileRunning(fn: (now: number, position: number) => void) {
    if (this.transport.state !== "started") return;
    const now = this.Tone.now();
    fn(now, this.transport.getSecondsAtTime(now));
  }

  private startClip(
    track: EngineTrack,
    clip: Clip,
    time: number,
    offset: number,
    duration: number,
    midClip: boolean
  ) {
    const buffer = this.buffers.get(clip.sourceId);
    if (!buffer) return;
    const length = clampToSource(offset, duration, buffer.duration);
    if (length <= 0) return;
    this.startedThisRun.add(clip.id);

    const source = new this.Tone.ToneBufferSource({
      url: buffer,
      fadeIn: midClip ? DECLICK_SECONDS : 0,
      fadeOut: DECLICK_SECONDS,
      curve: "linear",
    }).connect(track.channel);
    source.onended = () => {
      this.active.delete(source);
      source.dispose();
    };
    this.active.set(source, track);
    source.start(time, offset, length);
  }

  // ---------------------------------------------------------------- teardown

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.transport.stop();
    this.transport.off("start", this.handleStart);
    this.transport.off("loopStart", this.handleStart);
    this.transport.off("stop", this.handleHalt);
    this.transport.off("pause", this.handleHalt);
    this.transport.off("loopEnd", this.handleHalt);
    this.tracks.forEach((track) => {
      this.clearTrackEvents(track);
      track.channel.dispose();
    });
    this.tracks.clear();
    if (this.endEvent !== null) this.transport.clear(this.endEvent);
    this.active.forEach((_, source) => source.dispose());
    this.active.clear();
    this.buffers.forEach((b) => b.dispose());
    this.buffers.clear();
    this.peaks.clear();
    this.transport.loop = false;
    this.master.dispose();
    this.listeners.clear();
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Loads Tone.js on demand (keeps it out of the server and initial bundles). */
export async function createAudioEngine(): Promise<AudioEngine> {
  const Tone = await import("tone");
  return new AudioEngine(Tone);
}
