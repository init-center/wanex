/** Private presentation data for the opaque renderer, never diagram-engine config. */
export interface DiagramTheme {
  readonly dark: boolean;
  readonly node: string;
  readonly canvas?: string;
  readonly text: string;
  readonly edge: string;
  readonly highlight: string;
  readonly font: string;
  readonly fontSize: number;
  readonly radius: number;
}

const HEX_COLOR = /^#[\da-f]{6}$/iu;

export function isDiagramTheme(value: unknown): value is DiagramTheme {
  if (typeof value !== "object" || value === null) return false;
  const theme = value as Record<string, unknown>;
  return typeof theme.dark === "boolean" &&
    [theme.node, theme.text, theme.edge, theme.highlight].every(color => typeof color === "string" && HEX_COLOR.test(color)) &&
    (theme.canvas === undefined || (typeof theme.canvas === "string" && HEX_COLOR.test(theme.canvas))) &&
    typeof theme.font === "string" && theme.font.length > 0 && theme.font.length <= 256 && /^[\w\s,"'-]+$/u.test(theme.font) &&
    typeof theme.fontSize === "number" && Number.isFinite(theme.fontSize) && theme.fontSize >= 8 && theme.fontSize <= 32 &&
    typeof theme.radius === "number" && Number.isFinite(theme.radius) && theme.radius >= 0 && theme.radius <= 32;
}

export function readDiagramTheme(element: HTMLElement): DiagramTheme | undefined {
  const css = getComputedStyle(element);
  // These probes resolve light-dark() through the actual shell color-scheme.
  // Restrict the cross-frame values to opaque sRGB, rather than passing CSS.
  const hex = (color: string) => {
    const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/u.exec(color);
    if (!rgb) return undefined;
    return "#" + rgb.slice(1).map(channel => Number(channel).toString(16).padStart(2, "0")).join("");
  };
  const canvas = hex(css.borderBottomColor);
  const theme = {
    dark: css.colorScheme === "dark" || css.colorScheme.includes("dark") && window.matchMedia("(prefers-color-scheme: dark)").matches,
    node: hex(css.backgroundColor),
    ...(canvas === undefined ? {} : { canvas }),
    text: hex(css.color),
    edge: hex(css.borderTopColor), highlight: hex(css.outlineColor), font: css.fontFamily,
    fontSize: parseFloat(css.fontSize), radius: parseFloat(css.borderRadius),
  };
  return isDiagramTheme(theme) ? theme : undefined;
}
