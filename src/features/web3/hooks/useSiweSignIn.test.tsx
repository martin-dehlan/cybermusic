// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

let sessionStatus: "loading" | "authenticated" | "unauthenticated" = "loading";
vi.mock("next-auth/react", () => ({
  signIn: vi.fn(),
  useSession: () => ({ status: sessionStatus, update: vi.fn() }),
}));
vi.mock("wagmi", () => ({
  useAccount: () => ({ address: "0x0000000000000000000000000000000000000001", chainId: 84532 }),
  useSignMessage: () => ({ signMessageAsync: vi.fn() }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
}));
vi.mock("wagmi/chains", () => ({ baseSepolia: { id: 84532 } }));

import { useSiweSignIn } from "./useSiweSignIn";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let canSign: boolean | undefined;
function Probe({ report }: { report: (v: boolean) => void }) {
  report(useSiweSignIn().canSign);
  return null;
}
const render = () => act(() => root!.render(<Probe report={(v) => (canSign = v)} />));

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe("useSiweSignIn canSign", () => {
  it("waits for the first session fetch (it sets the CSRF cookie a sign-in must match)", () => {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    sessionStatus = "loading";
    render();
    expect(canSign).toBe(false);

    sessionStatus = "unauthenticated";
    render();
    expect(canSign).toBe(true);
  });
});
