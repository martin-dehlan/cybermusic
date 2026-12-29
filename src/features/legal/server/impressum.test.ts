import { describe, expect, it } from "vitest";
import { PLACEHOLDER, readImpressum } from "./impressum";

const full = { IMPRESSUM_NAME: " Erika Example ", IMPRESSUM_ADDRESS: "Example Street 1, 12345 Example Town ,Germany" };

describe("readImpressum", () => {
  it("returns the name and one line per part of the address", () => {
    expect(readImpressum({ ...full, NODE_ENV: "production" })).toEqual({
      name: "Erika Example",
      address: ["Example Street 1", "12345 Example Town", "Germany"],
    });
    expect(readImpressum({ ...full, IMPRESSUM_ADDRESS: "Example Street 1\n12345 Example Town" })?.address).toHaveLength(2);
  });

  it.each([{}, { ...full, IMPRESSUM_NAME: " " }, { ...full, IMPRESSUM_ADDRESS: " , " }, { ...full, IMPRESSUM_ADDRESS: undefined }])(
    "incomplete values: a placeholder in dev, nothing in production (%o)",
    (env) => {
      expect(readImpressum({ ...env, NODE_ENV: "development" })).toEqual(PLACEHOLDER);
      expect(readImpressum({ ...env, NODE_ENV: "production" })).toBeNull();
    }
  );
});
