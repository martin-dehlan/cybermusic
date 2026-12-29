import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { PLACEHOLDER } from "./server/impressum";

let server: Server | undefined;
let brokenPage: string | undefined;
afterEach(() => {
  server?.close();
  brokenPage = undefined;
});

/** Runs scripts/smoke-legal.mjs against a stub (pages answer 200, brokenPage 500) and returns its exit code and output. */
async function smoke(status: number, impressum: unknown, ...flags: string[]) {
  server = createServer((req, res) => {
    const api = req.url === "/api/impressum";
    res.writeHead(api ? status : req.url === brokenPage ? 500 : 200).end(api ? JSON.stringify(impressum) : "ok");
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return new Promise<{ code: number; out: string }>((done) =>
    execFile(process.execPath, ["scripts/smoke-legal.mjs", base, ...flags], (err, stdout, stderr) =>
      done({ code: err ? Number(err.code) : 0, out: stdout + stderr })
    )
  );
}

describe("scripts/smoke-legal.mjs", () => {
  it("passes with a name and an address, and prints neither", async () => {
    const { code, out } = await smoke(200, { name: "Erika Example", address: ["Example Street 1"] });
    expect(code).toBe(0);
    expect(out).not.toMatch(/Erika|Street/);
  });

  it.each([
    [503, { error: "not set" }],
    [200, PLACEHOLDER],
    [200, { name: "Erika Example", address: [] }],
  ])("fails in production without a real Impressum (%i, %o)", async (status, body) => {
    expect((await smoke(status, body)).code).toBe(1);
  });

  it("fails when a page is broken, also on the preview", async () => {
    brokenPage = "/privacy";
    expect((await smoke(200, { name: "Erika Example", address: ["Example Street 1"] }, "--preview")).code).toBe(1);
  });

  it("only warns on the preview", async () => {
    const { code, out } = await smoke(503, {}, "--preview");
    expect(code).toBe(0);
    expect(out).toContain("Warning");
  });
});
