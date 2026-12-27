// @vitest-environment happy-dom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrackRow } from "./TrackRow";
import type { Track } from "@/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const track: Track = {
  id: 1,
  songId: 1,
  instrument: "Bass",
  creatorId: "owner",
  editorId: "claimer",
  status: "editing",
  ipfsUrl: null,
  createdAt: 0,
};

const noop = () => {};

describe("TrackRow", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(props: Partial<ComponentProps<typeof TrackRow>>) {
    act(() =>
      root.render(
        <TrackRow
          track={track}
          index={0}
          volume={0.8}
          muted={false}
          solo={false}
          isOwner={false}
          canAddAudio={false}
          canReport={false}
          isDimmed={false}
          isDragOver={false}
          isUploading={false}
          isRecording={false}
          recordingTime={0}
          beatPx={20}
          barPx={80}
          contentWidth={800}
          viewportWidth={800}
          onVolumeChange={noop}
          onToggleMute={noop}
          onToggleSolo={noop}
          onUpload={noop}
          onRecord={noop}
          onDelete={noop}
          onReport={noop}
          onDragStart={noop}
          onDragOver={noop}
          onDragEnd={noop}
          onDropFile={noop}
          onDragFileOver={noop}
          onDragFileLeave={noop}
          {...props}
        />
      )
    );
  }

  const button = (title: string) => container.querySelector(`button[title="${title}"]`);

  function dropAudio() {
    const lane = [...container.querySelectorAll("span")].find((s) => /audio/i.test(s.textContent ?? ""))!;
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { files: [new File(["x"], "take.wav", { type: "audio/wav" })] } });
    act(() => void lane.dispatchEvent(event));
    return event;
  }

  it("gives a musician who claimed the track upload and record, but not delete (#102)", () => {
    const onDropFile = vi.fn();
    render({ canAddAudio: true, onDropFile });
    expect(button("Upload audio")).not.toBeNull();
    expect(button("Record")).not.toBeNull();
    expect(button("Delete track")).toBeNull();
    dropAudio();
    expect(onDropFile).toHaveBeenCalledOnce();
  });

  it("empties the file input, so the same file can be picked again after a cancel (M6.2)", () => {
    const onUpload = vi.fn();
    render({ canAddAudio: true, onUpload });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["x"], "take.wav", { type: "audio/wav" });
    let value = "take.wav";
    Object.defineProperty(input, "files", { get: () => (value ? [file] : []) });
    Object.defineProperty(input, "value", { get: () => value, set: (v: string) => (value = v) });
    act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(onUpload).toHaveBeenCalledWith(file);
    expect(value).toBe("");
  });

  it("offers no way to add audio to anyone else, and keeps a dropped file from replacing the page", () => {
    const onDropFile = vi.fn();
    render({ canAddAudio: false, onDropFile });
    expect(button("Upload audio")).toBeNull();
    expect(button("Record")).toBeNull();
    expect(container.textContent).not.toContain("Drop audio");
    expect(dropAudio().defaultPrevented).toBe(true);
    expect(onDropFile).not.toHaveBeenCalled();
  });

  it("offers a report button only where the page allows it (M6.3)", () => {
    const onReport = vi.fn();
    render({ onReport });
    expect(button("Report track")).toBeNull();
    render({ canReport: true, onReport });
    act(() => (button("Report track") as HTMLButtonElement).click());
    expect(onReport).toHaveBeenCalledOnce();
  });

  it("keeps the stop button while recording, even once the song no longer takes audio", () => {
    render({ canAddAudio: false, isRecording: true });
    expect(button("Stop recording")).not.toBeNull();
    expect(button("Upload audio")).toBeNull();
    render({ canAddAudio: true, isRecording: true, track: { ...track, ipfsUrl: "https://example.test/a" } });
    expect(button("Stop recording")).not.toBeNull();
  });

  it("never uploads and records at once: the finished upload would take the stop button away", () => {
    render({ canAddAudio: true, isRecording: true });
    expect(button("Upload audio")).toBeNull();
    expect(button("Stop recording")).toHaveProperty("disabled", false);
    render({ canAddAudio: true, isUploading: true });
    expect(button("Record")).toHaveProperty("disabled", true);
  });
});
