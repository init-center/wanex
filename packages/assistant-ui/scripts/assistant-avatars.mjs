import { readFile, writeFile } from "node:fs/promises";

/** Compile trusted repository drawings only; this is not an uploaded-SVG parser. */
export function compileAssistantAvatar(id, svg) {
  if (
    !/^[a-z]+$/.test(id) ||
    /<script|<image|<foreignObject|\bhref=|\bon\w+=|\bstyle=|[{}]/i.test(svg) ||
    [...svg.matchAll(/<\/?([\w:-]+)/g)].some(
      ([, tag]) => !["svg", "title", "path", "g", "ellipse", "circle", "defs", "clipPath"].includes(tag),
    )
  ) {
    throw new Error(`Unexpected bundled avatar content: ${id}`);
  }
  // Only local, explicitly declared face clips may enter JSX. Each rendered instance owns its IDs.
  const clipId = `face-${id}`;
  const definitions = [...svg.matchAll(/<clipPath id="([^"]+)"/g)];
  if (
    definitions.length > 1 ||
    definitions.some(([, value]) => value !== clipId) ||
    [...svg.matchAll(/\bid="([^"]*)"/g)].length !== definitions.length ||
    [...svg.matchAll(/\bclip-path="([^"]*)"/g)].some(
      ([, value]) => definitions.length !== 1 || value !== `url(#${clipId})`,
    ) ||
    /url\s*\(/i.test(svg.replaceAll(`clip-path="url(#${clipId})"`, ""))
  ) {
    throw new Error(`Unexpected bundled avatar clip: ${id}`);
  }
  let eyes = 0;
  const body = svg
    .replace(/\sclass="av-(?:body|look|eye)"/g, "")
    .replace(/^<svg[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replace(/<title>[^<]*<\/title>/, "")
    .replace(
      /(<g\b[^>]*\bdata-part="eye-(?:far|near)"[^>]*>)(<path\b[^>]*\/>)(<\/g>)/g,
      (_, open, eye, close) => {
        eyes++;
        // The approved artwork looks in portrait coordinates; the eye path
        // blinks around its own bounds inside the authored position/rotation.
        return `<g className={styles.look} data-ui-avatar-part="look">${open}${eye.replace("<path", '<path className={styles.eye} data-ui-avatar-part="eye"')}${close}</g>`;
      },
    )
    .replaceAll(`id="${clipId}"`, 'id={`${idPrefix}-' + clipId + '`}')
    .replaceAll(`clip-path="url(#${clipId})"`, 'clipPath={`url(#${idPrefix}-' + clipId + ')`}')
    .replace(/\b(stroke-width|stroke-linecap|stroke-linejoin)=/g, (attribute) =>
      attribute.replace(/-([a-z])/g, (_, char) => char.toUpperCase()),
    );
  if (eyes !== 2) throw new Error(`Expected two semantic eye paths in ${id}`);
  return `  ${id}: ${definitions.length ? "(idPrefix)" : "()"} => <g className={styles.body}>${body}</g>,`;
}

/** Compile only the eight trusted local drawings; never accept uploaded SVG here. */
export async function writeAssistantAvatars({ check = false } = {}) {
  const root = new URL("../", import.meta.url);
  const records = JSON.parse(
    await readFile(new URL("src/assets/assistant-avatars/manifest.json", root), "utf8"),
  );
  const portraits = [];
  for (const { id, file } of records) {
    const svg = await readFile(new URL(`src/assets/assistant-avatars/${file}`, root), "utf8");
    if (file !== `${id}.svg`) {
      throw new Error(`Unexpected bundled avatar content: ${id}`);
    }
    portraits.push(compileAssistantAvatar(id, svg));
  }
  const source = `/* Generated from the approved SVG originals by scripts/assistant-avatars.mjs. Do not edit. */\nimport type { ReactNode } from "react";\nimport type { AssistantAvatarId } from "@wanex/assistant/assistants";\nimport styles from "./styles.module.css";\n\nexport const avatarArtwork: Record<AssistantAvatarId, (idPrefix: string) => ReactNode> = {\n${portraits.join("\n")}\n};\n`;
  const path = new URL("src/ui/assistant-avatar/artwork.tsx", root);
  if (check) {
    if ((await readFile(path, "utf8")) !== source)
      throw new Error(
        "Avatar components are stale; run pnpm --filter @wanex/assistant-ui build:browser",
      );
  } else if (
    (await readFile(path, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
    })) !== source
  ) {
    await writeFile(path, source);
  }
}
