import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CLIENT_SCRIPT } from "../src/generated/client-script.js";

it("ships the complete provider-mark license inside the distributed browser asset", () => {
  const license = readFileSync(new URL("../src/assets/provider-marks/LICENSE", import.meta.url), "utf8").trim();
  expect(license).toContain("Copyright (c) 2023 LobeHub");
  expect(CLIENT_SCRIPT.startsWith(`/*! Bundled provider marks: LobeHub lobe-icons v6.0.0\n${license}\n*/`)).toBe(true);
  expect(CLIENT_SCRIPT.indexOf("*/")).toBeGreaterThan(CLIENT_SCRIPT.indexOf("SOFTWARE."));
});
