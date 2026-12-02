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
 */
export function useAudioEngine(): AudioEngine | null {
  const [engine, setEngine] = useState<AudioEngine | null>(null);

  useEffect(() => {
    let cancelled = false;
    let created: AudioEngine | null = null;
    createAudioEngine().then((e) => {
      if (cancelled) {
        e.dispose();
        return;
      }
      created = e;
      setEngine(e);
    });
    return () => {
      cancelled = true;
      created?.dispose();
      setEngine(null);
    };
  }, []);

  return engine;
}

/** Subscribes to the engine's transport state (status, tempo, loop, duration). */
export function useEngineState(engine: AudioEngine | null): EngineState {
  return useSyncExternalStore(
    engine ? engine.subscribe : noopSubscribe,
    engine ? engine.getState : idleSnapshot,
    idleSnapshot
  );
}
