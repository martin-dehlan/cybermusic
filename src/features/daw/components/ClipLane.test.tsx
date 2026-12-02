// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClipLane } from "./ClipLane";
import type { Clip } from "../engine/clips";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const clip: Clip = { id: "c1", sourceId: "s", start: 1, offset: 0, duration: 2 };

function pointer(type: string, clientX: number) {
  return new PointerEvent(type, { bubbles: true, cancelable: true, clientX, pointerId: 1, button: 0 });
}

describe("ClipLane", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    HTMLElement.prototype.setPointerCapture ??= () => {};
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(onCommit: (clips: Clip[]) => void) {
    act(() =>
      root.render(
        <ClipLane
          clips={[clip]}
          engine={null}
          sourcesVersion={0}
          instrument="Bass"
          pxPerSecond={100}
          scrollLeft={0}
          viewportWidth={800}
          grid={0}
          editable
          selectedClipId={null}
          onSelect={() => {}}
          onCommit={onCommit}
          onBackgroundPointerDown={() => {}}
        />
      )
    );
  }

  it("commits a trim exactly once", () => {
    const onCommit = vi.fn();
    render(onCommit);
    const handle = container.querySelector('[title="Trim end"]')!;
    act(() => {
      handle.dispatchEvent(pointer("pointerdown", 300));
    });
    act(() => {
      handle.dispatchEvent(pointer("pointermove", 250));
    });
    act(() => {
      handle.dispatchEvent(pointer("pointerup", 250));
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0][0][0]).toMatchObject({ start: 1, duration: 1.5 });
  });

  it("commits a move exactly once and not for a plain click", () => {
    const onCommit = vi.fn();
    render(onCommit);
    const box = container.querySelector('[data-clip-id="c1"]')!;
    act(() => {
      box.dispatchEvent(pointer("pointerdown", 150));
    });
    act(() => {
      box.dispatchEvent(pointer("pointerup", 150));
    });
    expect(onCommit).not.toHaveBeenCalled();

    act(() => {
      box.dispatchEvent(pointer("pointerdown", 150));
    });
    act(() => {
      box.dispatchEvent(pointer("pointermove", 250));
    });
    act(() => {
      box.dispatchEvent(pointer("pointerup", 250));
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0][0][0]).toMatchObject({ start: 2 });
  });
});
