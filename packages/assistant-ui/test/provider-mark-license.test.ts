import { readFileSync } from "node:fs";
import { expect, it } from "vite-plus/test";
import { CLIENT_SCRIPT } from "../src/generated/client-script.js";
import { DIAGRAM_SCRIPT } from "../src/generated/diagram-script.js";

it("ships the complete provider-mark license inside the distributed browser asset", () => {
  const license = readFileSync(new URL("../src/assets/provider-marks/LICENSE", import.meta.url), "utf8").trim();
  expect(license).toContain("Copyright (c) 2023 LobeHub");
  expect(CLIENT_SCRIPT.startsWith(`/*! Bundled provider marks: LobeHub lobe-icons v6.0.0\n${license}\n*/`)).toBe(true);
  expect(CLIENT_SCRIPT.indexOf("*/")).toBeGreaterThan(CLIENT_SCRIPT.indexOf("SOFTWARE."));
});

it("ships actual rich-content dependency notices without eagerly bundling the diagram renderer", () => {
  for (const name of ["react-markdown", "remark-gfm", "remark-math", "rehype-katex", "katex", "highlight.js"]) {
    expect(CLIENT_SCRIPT).toContain(`\n${name}@`);
  }
  expect(CLIENT_SCRIPT).toContain("Redistribution and use in source and binary forms");
  expect(CLIENT_SCRIPT).not.toContain("\nmermaid@");
  expect(CLIENT_SCRIPT).not.toContain("\npele@");
  expect(DIAGRAM_SCRIPT).not.toContain("\nmermaid@");
  expect(DIAGRAM_SCRIPT).toContain("\npele@");
  expect(DIAGRAM_SCRIPT).toContain("Copyright (c) 2026 kepano");
  expect(DIAGRAM_SCRIPT).toContain("Permission is hereby granted, free of charge");
  expect(DIAGRAM_SCRIPT.length).toBeLessThan(1_000_000);
});

it("ships the Lucide license for the unified product vocabulary", () => {
  const license = readFileSync(new URL("../node_modules/lucide-react/LICENSE", import.meta.url), "utf8").trim();
  expect(CLIENT_SCRIPT).toContain("\nlucide-react@");
  expect(CLIENT_SCRIPT).toContain(license);
  expect(CLIENT_SCRIPT).not.toContain("\n@hugeicons/");
});
