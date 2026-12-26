// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRecorder } from "./useRecorder";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeRecorder {
  static isTypeSupported = () => true;
  state = "inactive";
  static broken = false;
  static last: FakeRecorder;
  onstop: (() => void) | null = null;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  constructor(public stream: MediaStream) {
    if (FakeRecorder.broken) throw new Error("NotSupportedError");
    FakeRecorder.last = this;
  }
  start() {
    this.state = "recording";
  }
  stop() {
    if (this.state === "inactive") throw new Error("InvalidStateError");
    this.end();
  }
  /** What the browser does by itself when the microphone goes away. */
  end() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["take"]) });
    this.onstop?.();
  }
}

describe("useRecorder", () => {
  let root: Root;
  let recorder: ReturnType<typeof useRecorder>;
  let allow: Array<() => void>;
  let stops: Array<ReturnType<typeof vi.fn>>;

  function Probe() {
    const value = useRecorder();
    // eslint-disable-next-line react-hooks/globals -- the test reads the hook's latest value
    recorder = value;
    return null;
  }

  beforeEach(() => {
    allow = [];
    stops = [];
    FakeRecorder.broken = false;
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: () =>
          new Promise((resolve) => {
            const stop = vi.fn();
            stops.push(stop);
            allow.push(() => resolve({ getTracks: () => [{ stop }] }));
          }),
      },
    });
    root = createRoot(document.createElement("div"));
    act(() => root.render(<Probe />));
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  it("opens the microphone once, even when started again before it is allowed", async () => {
    await act(async () => {
      const first = recorder.startRecording();
      const second = recorder.startRecording();
      allow.forEach((yes) => yes());
      await Promise.all([first, second]);
    });
    expect(stops).toHaveLength(1);
    expect(recorder.recording).toBe(true);
  });

  it("releases the microphone when the page is left during a take", async () => {
    await act(async () => {
      const start = recorder.startRecording();
      allow[0]();
      await start;
    });
    act(() => root.unmount());
    expect(stops[0]).toHaveBeenCalled();
  });

  it("releases the microphone when it is allowed only after the page was left", async () => {
    const start = recorder.startRecording();
    act(() => root.unmount());
    await act(async () => {
      allow[0]();
      await start;
    });
    expect(stops[0]).toHaveBeenCalled();
  });

  it("releases the microphone when the browser cannot record", async () => {
    FakeRecorder.broken = true;
    await act(async () => {
      const start = recorder.startRecording();
      allow[0]();
      await expect(start).rejects.toThrow("NotSupportedError");
    });
    expect(stops[0]).toHaveBeenCalled();
    expect(recorder.recording).toBe(false);
  });

  describe("when the microphone went away during a take", () => {
    beforeEach(async () => {
      await act(async () => {
        const start = recorder.startRecording();
        allow[0]();
        await start;
      });
      act(() => FakeRecorder.last.end());
    });

    it("still hands over the take on stop", async () => {
      let blob: Blob | undefined;
      await act(async () => {
        void recorder.stopRecording().then((take) => (blob = take.blob));
      });
      expect(blob?.size).toBe(4);
      expect(recorder.recording).toBe(false);
    });

    it("can still be cancelled", () => {
      const clear = vi.spyOn(globalThis, "clearInterval");
      act(() => recorder.cancelRecording());
      expect(recorder.recording).toBe(false);
      expect(clear).toHaveBeenCalled();
      clear.mockRestore();
    });
  });
});
