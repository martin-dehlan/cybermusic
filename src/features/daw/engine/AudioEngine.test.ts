import { beforeEach, describe, expect, it } from "vitest";
import { AudioEngine, type ToneModule } from "./AudioEngine";
import type { Clip } from "./clips";

/**
 * A minimal stand-in for Tone.js: a transport that records scheduled events and emits
 * start/stop/pause/loop events, plus sources that record how they were started.
 */
class FakeTransport {
  state: "started" | "stopped" | "paused" = "stopped";
  private _seconds = 0;
  bpm = { value: 120 };
  PPQ = 192;
  timeSignature: number | number[] = 4;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  events = new Map<number, { cb: (time: number) => void; at: number }>();
  private nextId = 1;
  private handlers = new Map<string, Set<(...args: number[]) => void>>();
  now = 10;

  on(name: string, fn: (...args: number[]) => void) {
    if (!this.handlers.has(name)) this.handlers.set(name, new Set());
    this.handlers.get(name)!.add(fn);
  }
  off(name: string, fn: (...args: number[]) => void) {
    this.handlers.get(name)?.delete(fn);
  }
  emit(name: string, ...args: number[]) {
    this.handlers.get(name)?.forEach((fn) => fn(...args));
  }
  schedule(cb: (time: number) => void, at: number) {
    const id = this.nextId++;
    this.events.set(id, { cb, at });
    return id;
  }
  clear(id: number) {
    this.events.delete(id);
  }
  cancel() {
    this.events.clear();
  }
  get seconds() {
    return this._seconds;
  }
  set seconds(s: number) {
    if (s === this._seconds) return;
    if (this.state === "started") {
      this.emit("stop", this.now);
      this._seconds = s;
      this.emit("start", this.now, s);
    } else {
      this._seconds = s;
    }
  }
  toTicks(s: number) {
    return (s / (60 / this.bpm.value)) * this.PPQ;
  }
  set ticks(t: number) {
    this.seconds = (t / this.PPQ) * (60 / this.bpm.value);
  }
  /** Test hook: put the (paused) position somewhere without emitting. */
  forceSeconds(s: number) {
    this._seconds = s;
  }
  getSecondsAtTime() {
    return this._seconds;
  }
  setLoopPoints(start: number, end: number) {
    this.loopStart = start;
    this.loopEnd = end;
  }
  start() {
    this.state = "started";
    this.emit("start", this.now, this._seconds);
  }
  pause(time = this.now) {
    this.state = "paused";
    this.emit("pause", time);
  }
  stop(time = this.now) {
    this.state = "stopped";
    this._seconds = 0;
    this.emit("stop", time);
  }
  /** Fires every event scheduled at `at` (what the clock does when it reaches that tick). */
  fireAt(at: number, time: number) {
    [...this.events.values()].filter((e) => e.at === at).forEach((e) => e.cb(time));
  }
}

interface StartCall {
  time: number;
  offset: number;
  duration: number;
  fadeIn: number;
  stoppedAt?: number;
  disposed?: boolean;
  dest?: unknown;
}

function makeFakeTone() {
  const transport = new FakeTransport();
  const sources: StartCall[] = [];
  const channels: Array<{ volume: { value: number }; solo: boolean; disposed: boolean }> = [];
  const durations = new Map<string, number>();
  const loads: Array<{ url: string; resolve: () => void }> = [];

  class Node {
    disposed = false;
    connect(dest: unknown) {
      (this as unknown as { dest: unknown }).dest = dest;
      return this;
    }
    toDestination() {
      return this;
    }
    dispose() {
      this.disposed = true;
      return this;
    }
  }
  class Volume extends Node {
    volume: { value: number };
    constructor(db: number) {
      super();
      this.volume = { value: db };
    }
  }
  /** Mirrors Tone 15's Volume: "muted" means volume === -Infinity. */
  class Channel extends Node {
    volume: { value: number };
    pan: { value: number };
    solo = false;
    private unmuted = 0;
    constructor(opts: { volume: number; pan: number }) {
      super();
      this.volume = { value: opts.volume };
      this.pan = { value: opts.pan };
      channels.push(this);
    }
    get mute() {
      return this.volume.value === -Infinity;
    }
    set mute(m: boolean) {
      if (!this.mute && m) {
        this.unmuted = this.volume.value;
        this.volume.value = -Infinity;
      } else if (this.mute && !m) {
        this.volume.value = this.unmuted;
      }
    }
  }
  class ToneAudioBuffer {
    duration = 0;
    disposed = false;
    load(url: string) {
      return new Promise<this>((resolve) => {
        loads.push({
          url,
          resolve: () => {
            this.duration = durations.get(url) ?? 0;
            resolve(this);
          },
        });
      });
    }
    dispose() {
      this.disposed = true;
    }
  }
  class ToneBufferSource extends Node {
    onended: () => void = () => {};
    call: StartCall | null = null;
    constructor(private opts: { fadeIn: number }) {
      super();
    }
    start(time: number, offset: number, duration: number) {
      this.call = { time, offset, duration, fadeIn: this.opts.fadeIn, dest: (this as unknown as { dest: unknown }).dest };
      sources.push(this.call);
      return this;
    }
    stop(time: number) {
      this.call!.stoppedAt = time;
      return this;
    }
    dispose() {
      if (this.call) this.call.disposed = true;
      return super.dispose();
    }
  }

  const drawQueue: Array<() => void> = [];
  const Tone = {
    getTransport: () => transport,
    getDraw: () => ({ schedule: (fn: () => void) => drawQueue.push(fn) }),
    Volume,
    Channel,
    ToneAudioBuffer,
    ToneBufferSource,
    gainToDb: (g: number) => (g <= 0 ? -Infinity : 20 * Math.log10(g)),
    start: async () => {},
    now: () => transport.now,
    immediate: () => transport.now,
  };

  /** Loads a source and resolves it immediately with `duration`. */
  async function load(engine: AudioEngine, id: string, duration: number) {
    durations.set(id, duration);
    const p = engine.loadSource(id, id);
    loads.find((l) => l.url === id)!.resolve();
    return p;
  }

  return { Tone: Tone as unknown as ToneModule, transport, sources, channels, loads, durations, drawQueue, load };
}

const clip = (over: Partial<Clip> = {}): Clip => ({
  id: "c1",
  sourceId: "a",
  start: 2,
  offset: 0,
  duration: 4,
  ...over,
});

describe("AudioEngine", () => {
  let fake: ReturnType<typeof makeFakeTone>;
  let engine: AudioEngine;

  beforeEach(() => {
    fake = makeFakeTone();
    engine = new AudioEngine(fake.Tone);
  });

  it("schedules a clip head as a transport event and starts it sample-accurately", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip()]);
    await engine.play();
    expect(fake.sources).toHaveLength(0);

    fake.transport.fireAt(2, 12.345);
    expect(fake.sources).toEqual([
      expect.objectContaining({ time: 12.345, offset: 0, duration: 4, fadeIn: 0 }),
    ]);
  });

  it("starts a clip mid-way at the right source offset when playing from inside it", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip({ offset: 1 })]);
    engine.seek(3.5);
    await engine.play();

    expect(fake.sources).toEqual([
      expect.objectContaining({ time: 10, offset: 2.5, duration: 2.5, fadeIn: expect.any(Number) }),
    ]);
    expect(fake.sources[0].fadeIn).toBeGreaterThan(0);
    // The clip's own event must not start it a second time in this run.
    fake.transport.fireAt(2, 11);
    expect(fake.sources).toHaveLength(1);
  });

  it("restarts sources at the new offset when seeking while playing", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip()]);
    engine.seek(3);
    await engine.play();
    engine.seek(5);

    expect(fake.sources).toHaveLength(2);
    expect(fake.sources[0].stoppedAt).toBe(10);
    expect(fake.sources[1]).toMatchObject({ offset: 3, duration: 1 });
  });

  it("never reads past the end of the source buffer", async () => {
    await fake.load(engine, "a", 3);
    engine.setClips("t1", [clip({ offset: 1, duration: 10 })]);
    engine.seek(2.5);
    await engine.play();
    expect(fake.sources[0]).toMatchObject({ offset: 1.5, duration: 1.5 });
  });

  it("catches a clip head that lands within one tick after the restart position", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip({ start: 2.001 })]);
    engine.seek(2);
    await engine.play();
    expect(fake.sources).toHaveLength(1);
    expect(fake.sources[0].time).toBeCloseTo(10.001, 6);
    fake.transport.fireAt(2.001, 10.001);
    expect(fake.sources).toHaveLength(1);
  });

  it("stops sounding clips at loop end and restarts underway clips at loop start", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip({ start: 0, duration: 8 })]);
    engine.setLoop({ start: 1, end: 3 });
    expect(fake.transport.loop).toBe(true);
    expect([fake.transport.loopStart, fake.transport.loopEnd]).toEqual([1, 3]);

    await engine.play();
    fake.transport.emit("loopEnd", 13);
    expect(fake.sources[0].stoppedAt).toBe(13);
    fake.transport.emit("loopStart", 13, 1);
    expect(fake.sources[1]).toMatchObject({ time: 13, offset: 1, duration: 7 });
  });

  it("pauses at the end of the arrangement when not looping", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip()]);
    expect(engine.getState().duration).toBe(6);
    await engine.play();
    fake.transport.fireAt(6, 16);
    fake.drawQueue.forEach((fn) => fn());
    expect(fake.transport.state).toBe("paused");
    expect(engine.getState().status).toBe("paused");
  });

  it("rewinds when play is pressed at the end", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip()]);
    engine.seek(6);
    await engine.play();
    expect(fake.transport.seconds).toBe(0);
  });

  it("does not schedule an end stop while looping", () => {
    engine.setClips("t1", [clip()]);
    const before = fake.transport.events.size;
    engine.setLoop({ start: 0, end: 4 });
    expect(fake.transport.events.size).toBe(before - 1);
    engine.setLoop(null);
    expect(fake.transport.events.size).toBe(before);
  });

  it("starts underway clips when their buffer finishes loading during playback", async () => {
    engine.setClips("t1", [clip()]);
    engine.seek(3);
    await engine.play();
    expect(fake.sources).toHaveLength(0);
    await fake.load(engine, "a", 10);
    expect(fake.sources).toEqual([expect.objectContaining({ offset: 1, duration: 3 })]);
  });

  it("decodes each source once", async () => {
    fake.durations.set("a", 5);
    const p1 = engine.loadSource("a", "a");
    const p2 = engine.loadSource("a", "a");
    expect(fake.loads).toHaveLength(1);
    fake.loads[0].resolve();
    expect(await p1).toBe(5);
    expect(await p2).toBe(5);
    expect(await engine.loadSource("a", "a")).toBe(5);
    expect(fake.loads).toHaveLength(1);
  });

  it("editing one track's clips during playback leaves other tracks sounding", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip({ id: "x", start: 0 })]);
    engine.setClips("t2", [clip({ id: "y", start: 0 })]);
    engine.seek(1);
    await engine.play();
    expect(fake.sources).toHaveLength(2);

    engine.setClips("t1", [clip({ id: "x", start: 0, offset: 0.5 })]);
    expect(fake.sources[0].stoppedAt).toBeDefined();
    expect(fake.sources[1].stoppedAt).toBeUndefined();
    expect(fake.sources[2]).toMatchObject({ offset: 1.5 });
  });

  it("keeps clips at the same seconds when the tempo changes", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip()]);
    engine.seek(1.5);
    engine.setTempo(90);
    expect(engine.getState().bpm).toBe(90);
    expect(fake.transport.bpm.value).toBe(90);
    expect(fake.transport.seconds).toBe(1.5);
    expect([...fake.transport.events.values()].map((e) => e.at).sort()).toEqual([2, 6]);
  });

  it("ignores invalid tempo, time signature and loop values", () => {
    const before = engine.getState();
    engine.setTempo(0);
    engine.setTempo(Number.NaN);
    engine.setTimeSignature({ numerator: 4, denominator: 3 });
    engine.setLoop({ start: 4, end: 2 });
    expect(engine.getState()).toBe(before);
  });

  it("sets the transport time signature", () => {
    engine.setTimeSignature({ numerator: 7, denominator: 8 });
    expect(fake.transport.timeSignature).toEqual([7, 8]);
    expect(engine.getState().timeSignature).toEqual({ numerator: 7, denominator: 8 });
  });

  it("drops invalid clips", () => {
    engine.setClips("t1", [clip({ duration: 0 }), clip({ id: "ok" }), clip({ id: "neg", start: -1 })]);
    expect(fake.transport.events.size).toBe(2); // one clip + end event
  });

  it("notifies subscribers with a new snapshot per change", async () => {
    const seen: string[] = [];
    engine.subscribe(() => seen.push(engine.getState().status));
    await engine.play();
    engine.pause();
    engine.stop();
    expect(seen).toEqual(["playing", "paused", "stopped"]);
  });

  it("removing a track disposes its sources and channel", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip({ start: 0 })]);
    await engine.play();
    engine.removeTrack("t1");
    expect(fake.sources[0].stoppedAt).toBe(10);
    expect(engine.getState().duration).toBe(0);
  });

  it("a fader at zero stays silent, and unmuting restores the fader level", () => {
    engine.setTrackMix("t1", { volume: 0.5, muted: true });
    const ch = fake.channels[0];
    expect(ch.volume.value).toBe(-Infinity);
    engine.setTrackMix("t1", { volume: 0, muted: false });
    expect(ch.volume.value).toBe(-Infinity);
    engine.setTrackMix("t1", { volume: 1 });
    expect(ch.volume.value).toBe(0);
    engine.setTrackMix("t1", { muted: true });
    engine.setTrackMix("t1", { muted: false });
    expect(ch.volume.value).toBe(0);
  });

  it("rewinds on play after the end even if the paused position is a hair short", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip()]);
    await engine.play();
    fake.transport.fireAt(6, 16);
    fake.drawQueue.forEach((fn) => fn());
    fake.transport.forceSeconds(6 - 1e-9);
    await engine.play();
    expect(fake.transport.seconds).toBe(0);
  });

  it("ignores clip and end events from ticks before the last halt", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip()]);
    await engine.play();
    fake.transport.now = 20;
    engine.pause();
    fake.transport.fireAt(2, 19.99);
    fake.transport.fireAt(6, 19.99);
    expect(fake.sources).toHaveLength(0);
    expect(fake.transport.state).toBe("paused");
    expect(engine.getState().status).toBe("paused");
  });

  it("removing a track releases its channel and solo", () => {
    engine.setTrackMix("t1", { solo: true });
    engine.removeTrack("t1");
    expect(fake.channels[0].solo).toBe(false);
  });

  it("releases a source only when no clip plays it", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip()]);
    engine.releaseSource("a");
    expect(engine.hasSource("a")).toBe(true);
    engine.setClips("t1", []);
    engine.releaseSource("a");
    expect(engine.hasSource("a")).toBe(false);
    expect(engine.getPeaks("a")).toBeNull();
  });

  it("drops a source released while it was loading, unless requested again", async () => {
    fake.durations.set("a", 5);
    const p = engine.loadSource("a", "a");
    engine.releaseSource("a");
    fake.loads[0].resolve();
    expect(await p).toBe(0);
    expect(engine.hasSource("a")).toBe(false);

    fake.durations.set("b", 5);
    const q = engine.loadSource("b", "b");
    engine.releaseSource("b");
    engine.loadSource("b", "b");
    fake.loads[1].resolve();
    expect(await q).toBe(5);
    expect(engine.hasSource("b")).toBe(true);
  });

  it("dispose detaches from the shared transport", async () => {
    await fake.load(engine, "a", 10);
    engine.setClips("t1", [clip()]);
    engine.dispose();
    expect(fake.transport.events.size).toBe(0);
    fake.transport.start();
    expect(fake.sources).toHaveLength(0);
  });
});
