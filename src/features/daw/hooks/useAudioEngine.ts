"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createAudioEngine, type AudioEngine, type EngineState } from "../engine/AudioEngine";
import { DEFAULT_BPM, DEFAULT_TIME_SIGNATURE } from "../engine/timing";

const IDLE_STATE: EngineState = {
  status: "stopped",
  bpm: DEFAULT_BPM,
  timeSignature: DEFAULT_TIME_SIGNATURE,
  loop: null,
  duration: 0,
};

const noopSubscribe = () => () => {};
const idleSnapshot = () => IDLE_STATE;

/**
 * Owns one AudioEngine for the lifetime of the calling component. Tone.js is loaded on
 * demand, so the engine is null until it is ready (and always null on the server).
 * `failed` is true when the engine could not be created (e.g. its chunk failed to load).
 */
export function useAudioEngine(): { engine: AudioEngine | null; failed: boolean } {
  const [engine, setEngine] = useState<AudioEngine | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let created: AudioEngine | null = null;
    createAudioEngine().then(
      (e) => {
        if (cancelled) {
          e.dispose();
          return;
        }
        created = e;
        setEngine(e);
      },
      () => {
        if (!cancelled) setFailed(true);
      }
    );
    return () => {
      cancelled = true;
      created?.dispose();
      setEngine(null);
    };
  }, []);

  return { engine, failed };
}

/** Subscribes to the engine's transport state (status, tempo, loop, duration). */
export function useEngineState(engine: AudioEngine | null): EngineState {
  return useSyncExternalStore(
    engine ? engine.subscribe : noopSubscribe,
    engine ? engine.getState : idleSnapshot,
    idleSnapshot
  );
}
