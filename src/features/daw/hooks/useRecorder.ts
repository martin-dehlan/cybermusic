"use client";

import { useState, useCallback, useEffect, useRef } from "react";

interface RecorderResult {
  blob: Blob;
  url: string;
  duration: number;
}

export function useRecorder() {
  const [recording, setRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval>>(undefined);
  const startTimeRef = useRef(0);
  const startingRef = useRef(false);
  const unmountedRef = useRef(false);

  /** False when nothing started: another start still waits for permission, or the page was left. */
  const startRecording = useCallback(async (): Promise<boolean> => {
    if (startingRef.current) return false;
    startingRef.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } finally {
      startingRef.current = false;
    }
    if (unmountedRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }
    const mediaRecorder = new MediaRecorder(stream, {
      mimeType: MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm",
    });

    chunksRef.current = [];
    mediaRecorderRef.current = mediaRecorder;

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };

    mediaRecorder.start(100);
    startTimeRef.current = Date.now();
    setRecording(true);
    setRecordingTime(0);

    timerRef.current = setInterval(() => {
      setRecordingTime((Date.now() - startTimeRef.current) / 1000);
    }, 100);
    return true;
  }, []);

  const stopRecording = useCallback((): Promise<RecorderResult> => {
    return new Promise((resolve) => {
      const mediaRecorder = mediaRecorderRef.current;
      if (!mediaRecorder) throw new Error("Not recording");

      clearInterval(timerRef.current);

      mediaRecorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        const url = URL.createObjectURL(blob);
        const duration = (Date.now() - startTimeRef.current) / 1000;

        // Stop all tracks to release microphone
        mediaRecorder.stream.getTracks().forEach((t) => t.stop());

        setRecording(false);
        resolve({ blob, url, duration });
      };

      mediaRecorder.stop();
    });
  }, []);

  const cancelRecording = useCallback(() => {
    const mediaRecorder = mediaRecorderRef.current;
    if (!mediaRecorder || mediaRecorder.state === "inactive") return;
    clearInterval(timerRef.current);
    mediaRecorder.stream.getTracks().forEach((t) => t.stop());
    mediaRecorder.stop();
    setRecording(false);
    setRecordingTime(0);
  }, []);

  // Leaving the page ends the take: no button is left to stop the microphone.
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      cancelRecording();
    };
  }, [cancelRecording]);

  return { recording, recordingTime, startRecording, stopRecording, cancelRecording };
}
