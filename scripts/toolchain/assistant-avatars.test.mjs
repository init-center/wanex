import { expect, it } from "vite-plus/test";
import { compileAssistantAvatar } from "../../packages/assistant-ui/scripts/assistant-avatars.mjs";

const svg = '<svg viewBox="0 0 256 256"><defs><clipPath id="face-ada"><path d="M0 0H10V10Z"/></clipPath></defs><g clip-path="url(#face-ada)"><path d="M0 0H20V20Z"/></g><g data-part="eye-far" transform="translate(5 5)"><path d="M0 0H1V2Z"/></g><g data-part="eye-near" transform="translate(8 5)"><path d="M0 0H1V2Z"/></g></svg>';

it("preserves eye geometry and scopes declared local clips to the mounted instance", () => {
  const result = compileAssistantAvatar("ada", svg);
  expect(result).toContain('id={`${idPrefix}-face-ada`}');
  expect(result).toContain('clipPath={`url(#${idPrefix}-face-ada)`}');
  expect(result.match(/className=\{styles.eye\}/g)).toHaveLength(2);
  expect(result).toContain('transform="translate(5 5)"');
  expect(result).not.toContain('<svg');
});

it("rejects active content, external or undeclared clips and missing eye groups", () => {
  for (const invalid of [
    svg.replace('<defs>', '<script>alert(1)</script><defs>'),
    svg.replace('<defs>', '<image href="https://example.test/a.svg"/><defs>'),
    svg.replace('clip-path="url(#face-ada)"', 'clip-path="url(https://example.test/a.svg)"'),
    svg.replace('clip-path="url(#face-ada)"', 'clip-path="url(#face-newton)"'),
    svg.replace('id="face-ada"', 'id="shared"'),
    svg.replace('<defs>', '<path id="face-ada" d="M0 0"/><defs>'),
    svg.replace('data-part="eye-near"', 'data-part="hair"'),
  ]) {
    expect(() => compileAssistantAvatar("ada", invalid)).toThrow();
  }
});
