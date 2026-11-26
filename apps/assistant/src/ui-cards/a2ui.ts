import type { JsonValue } from "@wanex/protocol";

export type A2uiJsonValue = JsonValue;

export const A2UI_PROTOCOL_VERSION = "1.0" as const;
export const A2UI_CATALOG_ID = "wanex.lunar.v1" as const;
export const A2UI_MEDIA_TYPE = "application/vnd.a2ui+json" as const;
export const A2UI_MAX_BYTES = 128 * 1024;
export const A2UI_MAX_COMPONENTS = 200;
export const A2UI_MAX_DEPTH = 12;
export const A2UI_MAX_TITLE_LENGTH = 160;
export const A2UI_MAX_SUBTITLE_LENGTH = 280;

export const A2UI_COMPONENT_TYPES = [
  "Stack",
  "Row",
  "Column",
  "Grid",
  "Card",
  "Tabs",
  "Divider",
  "Text",
  "Metric",
  "Badge",
  "Table",
  "Chart",
  "TextField",
  "Select",
  "Checkbox",
  "Toggle",
  "Slider",
  "Button",
] as const;

export type A2uiComponentType = (typeof A2UI_COMPONENT_TYPES)[number];

const COMPONENT_TYPE_SET = new Set<string>(A2UI_COMPONENT_TYPES);
const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

export type A2uiTone = "neutral" | "accent" | "positive" | "warning" | "danger";

export interface A2uiTabItem {
  readonly id: string;
  readonly label: string;
  readonly childId: string;
}

export interface A2uiTableColumn {
  readonly key: string;
  readonly label: string;
  readonly align?: "left" | "center" | "right";
  readonly sortable?: boolean;
}

export interface A2uiSelectOption {
  readonly value: string;
  readonly label: string;
}

export interface A2uiChartDatum {
  readonly label: string;
  readonly value: number;
  readonly tone?: A2uiTone;
}

export interface A2uiComponentBase {
  readonly id: string;
  readonly type: A2uiComponentType;
}

export interface A2uiStackNode extends A2uiComponentBase {
  readonly type: "Stack" | "Row" | "Column";
  readonly direction?: "row" | "column";
  readonly gap?: "xs" | "sm" | "md" | "lg";
  readonly align?: "start" | "center" | "end" | "stretch";
  readonly justify?: "start" | "center" | "end" | "between";
  readonly wrap?: boolean;
  readonly children: readonly string[];
}

export interface A2uiGridNode extends A2uiComponentBase {
  readonly type: "Grid";
  readonly columns?: number;
  readonly gap?: "xs" | "sm" | "md" | "lg";
  readonly children: readonly string[];
}

export interface A2uiCardNode extends A2uiComponentBase {
  readonly type: "Card";
  readonly title?: string;
  readonly subtitle?: string;
  readonly tone?: A2uiTone;
  readonly children: readonly string[];
}

export interface A2uiTabsNode extends A2uiComponentBase {
  readonly type: "Tabs";
  readonly bind?: string;
  readonly defaultTab?: string;
  readonly tabs: readonly A2uiTabItem[];
}

export interface A2uiDividerNode extends A2uiComponentBase {
  readonly type: "Divider";
  readonly label?: string;
}

export interface A2uiTextNode extends A2uiComponentBase {
  readonly type: "Text";
  readonly text?: string;
  readonly bind?: string;
  readonly variant?: "body" | "heading" | "subheading" | "caption" | "code" | "muted";
  readonly tone?: A2uiTone;
}

export interface A2uiMetricNode extends A2uiComponentBase {
  readonly type: "Metric";
  readonly label: string;
  readonly value?: string | number;
  readonly bind?: string;
  readonly unit?: string;
  readonly delta?: string;
  readonly deltaTone?: A2uiTone;
  readonly caption?: string;
}

export interface A2uiBadgeNode extends A2uiComponentBase {
  readonly type: "Badge";
  readonly label?: string;
  readonly bind?: string;
  readonly tone?: A2uiTone;
}

export interface A2uiTableNode extends A2uiComponentBase {
  readonly type: "Table";
  readonly columns: readonly A2uiTableColumn[];
  readonly rows?: readonly Record<string, JsonValue>[];
  readonly rowsBind?: string;
  readonly searchable?: boolean;
  readonly maxRows?: number;
  readonly emptyText?: string;
}

export interface A2uiChartNode extends A2uiComponentBase {
  readonly type: "Chart";
  readonly chartType: "bar" | "line" | "pie";
  readonly title?: string;
  readonly data?: readonly A2uiChartDatum[];
  readonly dataBind?: string;
  readonly labelKey?: string;
  readonly valueKey?: string;
  readonly unit?: string;
  readonly height?: number;
}

export interface A2uiTextFieldNode extends A2uiComponentBase {
  readonly type: "TextField";
  readonly label: string;
  readonly bind: string;
  readonly placeholder?: string;
  readonly multiline?: boolean;
  readonly inputType?: "text" | "number" | "email" | "url";
  readonly helperText?: string;
}

export interface A2uiSelectNode extends A2uiComponentBase {
  readonly type: "Select";
  readonly label: string;
  readonly bind: string;
  readonly options: readonly A2uiSelectOption[];
  readonly placeholder?: string;
}

export interface A2uiCheckboxNode extends A2uiComponentBase {
  readonly type: "Checkbox" | "Toggle";
  readonly label: string;
  readonly bind: string;
  readonly description?: string;
}

export interface A2uiSliderNode extends A2uiComponentBase {
  readonly type: "Slider";
  readonly label: string;
  readonly bind: string;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly unit?: string;
}

export interface A2uiButtonNode extends A2uiComponentBase {
  readonly type: "Button";
  readonly label: string;
  readonly action: string;
  readonly variant?: "primary" | "secondary" | "ghost" | "danger";
  readonly payload?: Record<string, JsonValue>;
  readonly disabledBind?: string;
  readonly once?: boolean;
}

export type A2uiComponentNode =
  | A2uiStackNode
  | A2uiGridNode
  | A2uiCardNode
  | A2uiTabsNode
  | A2uiDividerNode
  | A2uiTextNode
  | A2uiMetricNode
  | A2uiBadgeNode
  | A2uiTableNode
  | A2uiChartNode
  | A2uiTextFieldNode
  | A2uiSelectNode
  | A2uiCheckboxNode
  | A2uiSliderNode
  | A2uiButtonNode;

export type A2uiMessage =
  | {
      readonly version?: "1.0";
      readonly createSurface: {
        readonly surfaceId: string;
        readonly catalogId?: string;
        readonly title?: string;
        readonly subtitle?: string;
        readonly rootId?: string;
      };
    }
  | {
      readonly version?: "1.0";
      readonly updateComponents: {
        readonly surfaceId: string;
        readonly components: readonly A2uiComponentNode[];
      };
    }
  | {
      readonly version?: "1.0";
      readonly updateDataModel: {
        readonly surfaceId: string;
        readonly path?: string;
        readonly value: JsonValue;
      };
    }
  | {
      readonly version?: "1.0";
      readonly deleteSurface: {
        readonly surfaceId: string;
      };
    };

export interface A2uiCardDocument {
  readonly version: typeof A2UI_PROTOCOL_VERSION;
  readonly catalogId: string;
  readonly surfaceId: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly rootId: string;
  readonly messages: readonly A2uiMessage[];
  readonly components: readonly A2uiComponentNode[];
  readonly dataModel: Record<string, JsonValue>;
}

export function isA2uiMediaType(mediaType: string | undefined): boolean {
  if (!mediaType) return false;
  return mediaType.split(";", 1)[0]?.trim().toLowerCase() === A2UI_MEDIA_TYPE;
}

export function normalizeA2uiCardInput(input: unknown): A2uiCardDocument {
  if (!isPlainObject(input)) {
    throw new Error("A2UI card payload must be a JSON object");
  }
  const hasMessages = Array.isArray(input.messages);
  let surfaceId = cleanId(input.surfaceId, "surface-main");
  let catalogId = A2UI_CATALOG_ID as string;
  let title = cleanOptionalString(input.title, A2UI_MAX_TITLE_LENGTH);
  let subtitle = cleanOptionalString(input.subtitle, A2UI_MAX_SUBTITLE_LENGTH);
  let rootId = cleanOptionalId(input.rootId);
  let componentMap = new Map<string, A2uiComponentNode>();
  let dataModel: Record<string, JsonValue> = {};
  let canonicalMessages: A2uiMessage[];

  if (hasMessages) {
    const rawMessages = input.messages as unknown[];
    if (rawMessages.length === 0 || rawMessages.length > 64) {
      throw new Error("A2UI messages must contain between 1 and 64 entries");
    }
    const parsedMessages: A2uiMessage[] = [];
    let activeSurfaceId: string | undefined;
    for (const raw of rawMessages) {
      if (!isPlainObject(raw)) {
        throw new Error("Each A2UI message must be an object");
      }
      if (raw.version !== undefined && raw.version !== A2UI_PROTOCOL_VERSION) {
        throw new Error(`Unsupported A2UI protocol version: ${String(raw.version)}`);
      }
      if (isPlainObject(raw.createSurface)) {
        const cs = raw.createSurface;
        const id = requiredId(cs.surfaceId, "createSurface.surfaceId");
        const nextCatalog = cleanOptionalString(cs.catalogId, 120) ?? A2UI_CATALOG_ID;
        if (nextCatalog !== A2UI_CATALOG_ID && nextCatalog !== "a2ui.standard.v1") {
          throw new Error(`Unsupported A2UI catalogId: ${nextCatalog}`);
        }
        activeSurfaceId = id;
        surfaceId = id;
        catalogId = nextCatalog;
        title = cleanOptionalString(cs.title, A2UI_MAX_TITLE_LENGTH) ?? title;
        subtitle = cleanOptionalString(cs.subtitle, A2UI_MAX_SUBTITLE_LENGTH) ?? subtitle;
        rootId = cleanOptionalId(cs.rootId) ?? rootId;
        componentMap = new Map();
        dataModel = {};
        parsedMessages.push({
          version: A2UI_PROTOCOL_VERSION,
          createSurface: {
            surfaceId: id,
            catalogId: nextCatalog,
            ...(title === undefined ? {} : { title }),
            ...(subtitle === undefined ? {} : { subtitle }),
            ...(rootId === undefined ? {} : { rootId }),
          },
        });
      } else if (isPlainObject(raw.updateComponents)) {
        const uc = raw.updateComponents;
        const id = requiredId(uc.surfaceId, "updateComponents.surfaceId");
        if (activeSurfaceId !== undefined && id !== activeSurfaceId) {
          throw new Error(`A2UI message targets unknown surfaceId: ${id}`);
        }
        activeSurfaceId ??= id;
        surfaceId = activeSurfaceId;
        if (!Array.isArray(uc.components) || uc.components.length === 0) {
          throw new Error("updateComponents.components must be a non-empty array");
        }
        const validated = validateComponentsBatch(uc.components);
        for (const node of validated) {
          componentMap.set(node.id, node);
        }
        if (componentMap.size > A2UI_MAX_COMPONENTS) {
          throw new Error(`A2UI card exceeds ${A2UI_MAX_COMPONENTS} components`);
        }
        parsedMessages.push({
          version: A2UI_PROTOCOL_VERSION,
          updateComponents: { surfaceId: id, components: validated },
        });
      } else if (isPlainObject(raw.updateDataModel)) {
        const ud = raw.updateDataModel;
        const id = requiredId(ud.surfaceId, "updateDataModel.surfaceId");
        if (activeSurfaceId !== undefined && id !== activeSurfaceId) {
          throw new Error(`A2UI message targets unknown surfaceId: ${id}`);
        }
        activeSurfaceId ??= id;
        surfaceId = activeSurfaceId;
        const safeValue = sanitizeJsonValue(ud.value, 0);
        const path = cleanOptionalString(ud.path, 256);
        if (!path || path === "/" || path === "@") {
          if (!isPlainObject(safeValue)) {
            throw new Error("Root updateDataModel value must be a JSON object");
          }
          dataModel = { ...dataModel, ...(safeValue as Record<string, JsonValue>) };
        } else {
          dataModel = setA2uiDataPath(dataModel, path, safeValue);
        }
        parsedMessages.push({
          version: A2UI_PROTOCOL_VERSION,
          updateDataModel: {
            surfaceId: id,
            ...(path === undefined ? {} : { path }),
            value: safeValue,
          },
        });
      } else if (isPlainObject(raw.deleteSurface)) {
        const ds = raw.deleteSurface;
        const id = requiredId(ds.surfaceId, "deleteSurface.surfaceId");
        if (id === activeSurfaceId) {
          componentMap = new Map();
          dataModel = {};
        }
        parsedMessages.push({
          version: A2UI_PROTOCOL_VERSION,
          deleteSurface: { surfaceId: id },
        });
      } else {
        throw new Error(
          "A2UI message must contain one of createSurface, updateComponents, updateDataModel, or deleteSurface",
        );
      }
    }
    canonicalMessages = parsedMessages;
  } else {
    if (!Array.isArray(input.components) || input.components.length === 0) {
      throw new Error("A2UI card requires a non-empty components array or messages stream");
    }
    if (input.components.length > A2UI_MAX_COMPONENTS) {
      throw new Error(`A2UI card exceeds ${A2UI_MAX_COMPONENTS} components`);
    }
    const validatedComponents = validateComponentsBatch(input.components, true);
    for (const node of validatedComponents) {
      componentMap.set(node.id, node);
    }
    if (input.dataModel !== undefined) {
      const safe = sanitizeJsonValue(input.dataModel, 0);
      if (!isPlainObject(safe)) {
        throw new Error("A2UI dataModel must be a JSON object");
      }
      dataModel = safe as Record<string, JsonValue>;
    }
    rootId = rootId ?? validatedComponents[0]?.id;
    title = title ?? "Interactive Card";
    canonicalMessages = [
      {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId,
          catalogId,
          title,
          ...(subtitle === undefined ? {} : { subtitle }),
          ...(rootId === undefined ? {} : { rootId }),
        },
      },
      {
        version: A2UI_PROTOCOL_VERSION,
        updateComponents: {
          surfaceId,
          components: validatedComponents,
        },
      },
      ...(Object.keys(dataModel).length > 0
        ? [
            {
              version: A2UI_PROTOCOL_VERSION,
              updateDataModel: {
                surfaceId,
                value: dataModel,
              },
            } satisfies A2uiMessage,
          ]
        : []),
    ];
  }

  const components = [...componentMap.values()];
  if (components.length === 0) {
    throw new Error("A2UI card surface has no components to render");
  }
  const resolvedRootId = rootId ?? (componentMap.has("root") ? "root" : components[0]!.id);
  if (!componentMap.has(resolvedRootId)) {
    throw new Error(`A2UI rootId '${resolvedRootId}' does not exist in components`);
  }
  validateComponentTree(componentMap, resolvedRootId);

  const document: A2uiCardDocument = {
    version: A2UI_PROTOCOL_VERSION,
    catalogId,
    surfaceId,
    title: title ?? "Interactive Card",
    ...(subtitle === undefined ? {} : { subtitle }),
    rootId: resolvedRootId,
    messages: canonicalMessages,
    components,
    dataModel,
  };

  const encodedBytes = new TextEncoder().encode(JSON.stringify(document)).byteLength;
  if (encodedBytes > A2UI_MAX_BYTES) {
    throw new Error(`A2UI card document exceeds ${A2UI_MAX_BYTES} byte limit`);
  }

  return document;
}

export function parseA2uiCardDocument(jsonText: string): A2uiCardDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("Invalid A2UI JSON document");
  }
  return normalizeA2uiCardInput(parsed);
}

export function parseA2uiPathSegments(path: string): readonly string[] {
  const trimmed = path.trim();
  if (!trimmed) return [];
  let normalized = trimmed;
  if (normalized.startsWith("@")) {
    normalized = normalized.slice(1);
  }
  const rawSegments = normalized.startsWith("/")
    ? normalized.slice(1).split("/")
    : normalized.split(/[./]+/);
  const segments: string[] = [];
  for (const segment of rawSegments) {
    if (!segment) continue;
    const unescaped = segment.replace(/~1/g, "/").replace(/~0/g, "~");
    if (FORBIDDEN_PATH_SEGMENTS.has(unescaped)) {
      throw new Error(`Forbidden A2UI data path segment: ${unescaped}`);
    }
    segments.push(unescaped);
  }
  return segments;
}

export function resolveA2uiDataPath(
  dataModel: Record<string, JsonValue>,
  path: string | undefined,
): JsonValue | undefined {
  if (!path) return undefined;
  let segments: readonly string[];
  try {
    segments = parseA2uiPathSegments(path);
  } catch {
    return undefined;
  }
  if (segments.length === 0) return dataModel;
  let cursor: JsonValue | undefined = dataModel;
  for (const segment of segments) {
    if (cursor === null || cursor === undefined) return undefined;
    if (Array.isArray(cursor)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= cursor.length) return undefined;
      cursor = cursor[index];
    } else if (typeof cursor === "object") {
      if (!Object.prototype.hasOwnProperty.call(cursor, segment)) return undefined;
      cursor = (cursor as Record<string, JsonValue>)[segment];
    } else {
      return undefined;
    }
  }
  return cursor;
}

export function setA2uiDataPath(
  dataModel: Record<string, JsonValue>,
  path: string,
  value: JsonValue,
): Record<string, JsonValue> {
  const segments = parseA2uiPathSegments(path);
  if (segments.length === 0) {
    if (!isPlainObject(value)) {
      throw new Error("Root dataModel value must be an object");
    }
    return { ...(value as Record<string, JsonValue>) };
  }
  const updateAt = (
    current: Record<string, JsonValue>,
    index: number,
  ): Record<string, JsonValue> => {
    const key = segments[index]!;
    if (index === segments.length - 1) {
      return { ...current, [key]: value };
    }
    const existing = Object.prototype.hasOwnProperty.call(current, key) ? current[key] : undefined;
    const nextChild =
      existing !== null && typeof existing === "object" && !Array.isArray(existing)
        ? (existing as Record<string, JsonValue>)
        : {};
    return {
      ...current,
      [key]: updateAt(nextChild, index + 1),
    };
  };
  return updateAt(dataModel, 0);
}

export function interpolateA2uiText(
  template: string,
  dataModel: Record<string, JsonValue>,
): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) => {
    const resolved = resolveA2uiDataPath(dataModel, expr);
    if (resolved === undefined || resolved === null) return "";
    if (typeof resolved === "string") return resolved;
    if (typeof resolved === "number" || typeof resolved === "boolean") return String(resolved);
    return JSON.stringify(resolved);
  });
}

export function formatA2uiTextFallback(
  doc: A2uiCardDocument,
  dataModel: Record<string, JsonValue> = doc.dataModel,
): string {
  const byId = new Map(doc.components.map((node) => [node.id, node]));
  const lines: string[] = [doc.title];
  if (doc.subtitle) lines.push(doc.subtitle);

  const visit = (id: string, depth: number): void => {
    if (depth > A2UI_MAX_DEPTH) return;
    const node = byId.get(id);
    if (!node) return;
    switch (node.type) {
      case "Stack":
      case "Row":
      case "Column":
      case "Grid":
        for (const childId of node.children) visit(childId, depth + 1);
        return;
      case "Card":
        if (node.title) lines.push(`\n## ${interpolateA2uiText(node.title, dataModel)}`);
        if (node.subtitle) lines.push(interpolateA2uiText(node.subtitle, dataModel));
        for (const childId of node.children) visit(childId, depth + 1);
        return;
      case "Tabs": {
        for (const tab of node.tabs) {
          lines.push(`\n[${tab.label}]`);
          visit(tab.childId, depth + 1);
        }
        return;
      }
      case "Divider":
        lines.push(node.label ? `--- ${node.label} ---` : "---");
        return;
      case "Text": {
        const bound = node.bind ? resolveA2uiDataPath(dataModel, node.bind) : undefined;
        const text =
          bound !== undefined && bound !== null
            ? formatScalar(bound)
            : node.text !== undefined
              ? interpolateA2uiText(node.text, dataModel)
              : "";
        if (text) lines.push(text);
        return;
      }
      case "Metric": {
        const bound = node.bind ? resolveA2uiDataPath(dataModel, node.bind) : undefined;
        const val = bound !== undefined && bound !== null ? formatScalar(bound) : formatScalar(node.value ?? "");
        const unit = node.unit ? ` ${node.unit}` : "";
        const delta = node.delta ? ` (${interpolateA2uiText(node.delta, dataModel)})` : "";
        lines.push(`- ${node.label}: ${val}${unit}${delta}`);
        return;
      }
      case "Badge": {
        const bound = node.bind ? resolveA2uiDataPath(dataModel, node.bind) : undefined;
        const label = bound !== undefined && bound !== null ? formatScalar(bound) : node.label ?? "";
        if (label) lines.push(`[${interpolateA2uiText(label, dataModel)}]`);
        return;
      }
      case "Table": {
        const rawRows = node.rowsBind
          ? resolveA2uiDataPath(dataModel, node.rowsBind)
          : node.rows;
        const rows = Array.isArray(rawRows) ? rawRows.filter(isPlainObject) : [];
        lines.push(node.columns.map((c) => c.label).join(" | "));
        for (const row of rows.slice(0, node.maxRows ?? 50)) {
          lines.push(node.columns.map((c) => formatScalar(row[c.key] ?? "")).join(" | "));
        }
        return;
      }
      case "Chart": {
        const points = resolveA2uiChartData(node, dataModel);
        if (node.title) lines.push(`${node.title}:`);
        for (const point of points) {
          lines.push(`- ${point.label}: ${point.value}${node.unit ? ` ${node.unit}` : ""}`);
        }
        return;
      }
      case "TextField":
      case "Select":
      case "Slider":
      case "Checkbox":
      case "Toggle": {
        const val = resolveA2uiDataPath(dataModel, node.bind);
        lines.push(`- ${node.label}: ${formatScalar(val ?? "")}`);
        return;
      }
      case "Button":
        lines.push(`[Action: ${node.label}]`);
        return;
    }
  };

  visit(doc.rootId, 0);
  return lines.join("\n").trim();
}

export function resolveA2uiChartData(
  node: A2uiChartNode,
  dataModel: Record<string, JsonValue>,
): readonly A2uiChartDatum[] {
  const source = node.dataBind ? resolveA2uiDataPath(dataModel, node.dataBind) : node.data;
  if (!Array.isArray(source)) return [];
  const labelKey = node.labelKey ?? "label";
  const valueKey = node.valueKey ?? "value";
  const points: A2uiChartDatum[] = [];
  for (const item of source) {
    if (!isPlainObject(item)) continue;
    const rawLabel = item[labelKey];
    const rawValue = item[valueKey];
    const numeric = typeof rawValue === "number" ? rawValue : Number(rawValue);
    if (!Number.isFinite(numeric)) continue;
    const label = typeof rawLabel === "string" ? rawLabel : formatScalar(rawLabel ?? "");
    const tone = normalizeTone(item.tone);
    points.push({
      label: label || `#${points.length + 1}`,
      value: numeric,
      ...(tone === undefined ? {} : { tone }),
    });
  }
  return points;
}

export interface A2uiSummaryField {
  readonly label: string;
  readonly value: string;
}

export function extractA2uiSummaryEntries(
  doc: A2uiCardDocument,
  dataModel: Record<string, JsonValue>,
  boolLabels: { readonly yes: string; readonly no: string } = { yes: "Yes", no: "No" },
): readonly A2uiSummaryField[] {
  const entries: A2uiSummaryField[] = [];
  const seen = new Set<string>();
  for (const node of doc.components) {
    if (
      node.type !== "TextField" &&
      node.type !== "Select" &&
      node.type !== "Checkbox" &&
      node.type !== "Toggle" &&
      node.type !== "Slider"
    ) {
      continue;
    }
    const raw = resolveA2uiDataPath(dataModel, node.bind);
    if (raw === undefined || raw === null) continue;
    let formatted: string;
    if (node.type === "Select") {
      const str = formatScalar(raw);
      formatted = node.options.find((opt) => opt.value === str)?.label ?? str;
    } else if (node.type === "Checkbox" || node.type === "Toggle") {
      formatted = raw ? boolLabels.yes : boolLabels.no;
    } else if (node.type === "Slider") {
      const str = formatScalar(raw);
      formatted = node.unit ? `${str} ${node.unit}` : str;
    } else {
      formatted = formatScalar(raw).trim();
      if (!formatted) continue;
    }
    const key = `${node.label}\u0000${node.bind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ label: node.label, value: formatted.slice(0, 120) });
    if (entries.length >= 12) break;
  }
  return entries;
}

export function formatA2uiActionSubmission(input: {
  readonly cardTitle: string;
  readonly surfaceId: string;
  readonly resourceId?: string;
  readonly action: string;
  readonly buttonLabel: string;
  readonly once?: boolean;
  readonly payload?: Record<string, JsonValue>;
  readonly summary?: readonly A2uiSummaryField[];
  readonly dataModel: Record<string, JsonValue>;
}): string {
  const envelope: Record<string, JsonValue> = {
    surfaceId: input.surfaceId,
    ...(input.resourceId === undefined ? {} : { resourceId: input.resourceId }),
    action: input.action,
    ...(input.once === true ? { once: true } : {}),
    ...(input.summary !== undefined && input.summary.length > 0
      ? {
          summary: input.summary.map((item) => ({
            label: item.label,
            value: item.value,
          })),
        }
      : {}),
    ...(input.payload !== undefined && Object.keys(input.payload).length > 0
      ? { payload: input.payload }
      : {}),
    ...(Object.keys(input.dataModel).length > 0 ? { data: input.dataModel } : {}),
  };
  const serialized = JSON.stringify(envelope);
  const boundedJson =
    serialized.length > 4_000 ? `${serialized.slice(0, 4_000)}…` : serialized;
  return `[Card Action: ${input.cardTitle} · ${input.buttonLabel}]\n${boundedJson}`;
}

function validateComponentsBatch(
  rawList: readonly unknown[],
  rejectDuplicates = false,
): A2uiComponentNode[] {
  const nodes: A2uiComponentNode[] = [];
  const seen = new Set<string>();
  const errors: string[] = [];
  for (let idx = 0; idx < rawList.length; idx += 1) {
    try {
      const node = validateComponent(rawList[idx]);
      if (rejectDuplicates && seen.has(node.id)) {
        errors.push(`Duplicate A2UI component id: ${node.id}`);
        continue;
      }
      seen.add(node.id);
      nodes.push(node);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`components[${idx}]: ${msg}`);
      if (errors.length >= 16) break;
    }
  }
  if (errors.length === 1) throw new Error(errors[0]!);
  if (errors.length > 1) {
    throw new Error(`Invalid A2UI components (${errors.length} issues):\n- ${errors.join("\n- ")}`);
  }
  return nodes;
}

function validateComponentTree(
  components: ReadonlyMap<string, A2uiComponentNode>,
  rootId: string,
): void {
  const visiting = new Set<string>();
  const errors: string[] = [];
  const walk = (id: string, depth: number): void => {
    if (errors.length >= 16) return;
    if (depth > A2UI_MAX_DEPTH) {
      errors.push(`A2UI component tree exceeds maximum depth (${A2UI_MAX_DEPTH})`);
      return;
    }
    if (visiting.has(id)) {
      errors.push(`A2UI component cycle detected at '${id}'`);
      return;
    }
    const node = components.get(id);
    if (!node) {
      errors.push(`A2UI references missing child component '${id}'`);
      return;
    }
    visiting.add(id);
    if ("children" in node) {
      for (const childId of node.children) {
        walk(childId, depth + 1);
      }
    } else if (node.type === "Tabs") {
      for (const tab of node.tabs) {
        walk(tab.childId, depth + 1);
      }
    }
    visiting.delete(id);
  };
  walk(rootId, 0);
  if (errors.length === 1) throw new Error(errors[0]!);
  if (errors.length > 1) {
    throw new Error(`Invalid A2UI component tree (${errors.length} issues):\n- ${errors.join("\n- ")}`);
  }
}

function isStandaloneBindingToken(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return (
    (trimmed.startsWith("@") && trimmed.length > 1 && !/\s/.test(trimmed)) ||
    (trimmed.startsWith("/") && trimmed.length > 1 && !/\s/.test(trimmed))
  );
}

function validateComponent(raw: unknown): A2uiComponentNode {
  if (!isPlainObject(raw)) {
    throw new Error("Each A2UI component must be an object");
  }
  const id = requiredId(raw.id, "component.id");
  const type = raw.type;
  if (typeof type !== "string" || !COMPONENT_TYPE_SET.has(type)) {
    throw new Error(`Unsupported A2UI component type: ${String(type)}`);
  }
  const componentType = type as A2uiComponentType;

  switch (componentType) {
    case "Stack":
    case "Row":
    case "Column": {
      const direction =
        componentType === "Row"
          ? "row"
          : componentType === "Column"
            ? "column"
            : raw.direction === "row" || raw.direction === "column"
              ? raw.direction
              : "column";
      const gap = normalizeGap(raw.gap);
      const align = normalizeAlign(raw.align);
      const justify = normalizeJustify(raw.justify);
      const rawChildren =
        raw.children !== undefined ? raw.children : typeof raw.child === "string" ? [raw.child] : undefined;
      return {
        id,
        type: componentType,
        direction,
        ...(gap === undefined ? {} : { gap }),
        ...(align === undefined ? {} : { align }),
        ...(justify === undefined ? {} : { justify }),
        ...(typeof raw.wrap === "boolean" ? { wrap: raw.wrap } : {}),
        children: validateChildIds(rawChildren, `${id}.children`),
      };
    }
    case "Grid": {
      const columns =
        typeof raw.columns === "number" && Number.isInteger(raw.columns) && raw.columns >= 1 && raw.columns <= 4
          ? raw.columns
          : 2;
      const gap = normalizeGap(raw.gap);
      const rawChildren =
        raw.children !== undefined ? raw.children : typeof raw.child === "string" ? [raw.child] : undefined;
      return {
        id,
        type: "Grid",
        columns,
        ...(gap === undefined ? {} : { gap }),
        children: validateChildIds(rawChildren, `${id}.children`),
      };
    }
    case "Card": {
      const title = cleanOptionalString(raw.title, 160);
      const subtitle = cleanOptionalString(raw.subtitle, 280);
      const tone = normalizeTone(raw.tone);
      const rawChildren =
        raw.children !== undefined
          ? raw.children
          : typeof raw.child === "string"
            ? [raw.child]
            : [];
      return {
        id,
        type: "Card",
        ...(title === undefined ? {} : { title }),
        ...(subtitle === undefined ? {} : { subtitle }),
        ...(tone === undefined ? {} : { tone }),
        children: validateChildIds(rawChildren, `${id}.children`),
      };
    }
    case "Tabs": {
      if (!Array.isArray(raw.tabs) || raw.tabs.length === 0 || raw.tabs.length > 12) {
        throw new Error(`Tabs '${id}' requires 1 to 12 tab items`);
      }
      const tabs: A2uiTabItem[] = raw.tabs.map((item, idx) => {
        if (!isPlainObject(item)) throw new Error(`Tabs '${id}' item ${idx} must be an object`);
        const rawChildId = item.childId ?? item.componentId ?? item.child;
        const childId = requiredId(rawChildId, `${id}.tabs[${idx}].childId`);
        const tabId = cleanOptionalId(item.id) ?? childId;
        return {
          id: tabId,
          label: requiredString(item.label ?? item.title, `${id}.tabs[${idx}].label`, 80),
          childId,
        };
      });
      const bind = cleanOptionalPath(raw.bind ?? raw.path);
      const defaultTab = cleanOptionalId(raw.defaultTab);
      return {
        id,
        type: "Tabs",
        ...(bind === undefined ? {} : { bind }),
        ...(defaultTab === undefined ? {} : { defaultTab }),
        tabs,
      };
    }
    case "Divider": {
      const label = cleanOptionalString(raw.label, 80);
      return {
        id,
        type: "Divider",
        ...(label === undefined ? {} : { label }),
      };
    }
    case "Text": {
      const explicitBind = cleanOptionalPath(raw.bind ?? raw.path);
      const promotedBind =
        explicitBind === undefined && isStandaloneBindingToken(raw.text)
          ? cleanOptionalPath(raw.text)
          : undefined;
      const bind = explicitBind ?? promotedBind;
      const text = promotedBind !== undefined ? undefined : cleanOptionalString(raw.text, 8_000);
      const variant =
        raw.variant === "body" ||
        raw.variant === "heading" ||
        raw.variant === "subheading" ||
        raw.variant === "caption" ||
        raw.variant === "code" ||
        raw.variant === "muted"
          ? raw.variant
          : undefined;
      const tone = normalizeTone(raw.tone);
      return {
        id,
        type: "Text",
        ...(text === undefined ? {} : { text }),
        ...(bind === undefined ? {} : { bind }),
        ...(variant === undefined ? {} : { variant }),
        ...(tone === undefined ? {} : { tone }),
      };
    }
    case "Metric": {
      const label = requiredString(raw.label ?? raw.title, `${id}.label`, 120);
      const explicitBind = cleanOptionalPath(raw.bind ?? raw.path);
      const promotedBind =
        explicitBind === undefined && isStandaloneBindingToken(raw.value)
          ? cleanOptionalPath(raw.value)
          : undefined;
      const bind = explicitBind ?? promotedBind;
      const value =
        promotedBind === undefined && (typeof raw.value === "string" || typeof raw.value === "number")
          ? raw.value
          : undefined;
      const unit = cleanOptionalString(raw.unit, 32);
      const delta = cleanOptionalString(raw.delta, 64);
      const deltaTone = normalizeTone(raw.deltaTone);
      const caption = cleanOptionalString(raw.caption, 180);
      return {
        id,
        type: "Metric",
        label,
        ...(value === undefined ? {} : { value }),
        ...(bind === undefined ? {} : { bind }),
        ...(unit === undefined ? {} : { unit }),
        ...(delta === undefined ? {} : { delta }),
        ...(deltaTone === undefined ? {} : { deltaTone }),
        ...(caption === undefined ? {} : { caption }),
      };
    }
    case "Badge": {
      const explicitBind = cleanOptionalPath(raw.bind ?? raw.path);
      const rawLabel = raw.label ?? raw.text;
      const promotedBind =
        explicitBind === undefined && isStandaloneBindingToken(rawLabel)
          ? cleanOptionalPath(rawLabel)
          : undefined;
      const bind = explicitBind ?? promotedBind;
      const label = promotedBind !== undefined ? undefined : cleanOptionalString(rawLabel, 80);
      const tone = normalizeTone(raw.tone);
      return {
        id,
        type: "Badge",
        ...(label === undefined ? {} : { label }),
        ...(bind === undefined ? {} : { bind }),
        ...(tone === undefined ? {} : { tone }),
      };
    }
    case "Table": {
      if (!Array.isArray(raw.columns) || raw.columns.length === 0 || raw.columns.length > 20) {
        throw new Error(`Table '${id}' requires 1 to 20 columns`);
      }
      const columns: A2uiTableColumn[] = raw.columns.map((col, idx) => {
        if (!isPlainObject(col)) throw new Error(`Table '${id}' column ${idx} must be an object`);
        const align =
          col.align === "left" || col.align === "center" || col.align === "right"
            ? col.align
            : undefined;
        const key = requiredString(col.key, `${id}.columns[${idx}].key`, 64);
        return {
          key,
          label: requiredString(col.label ?? col.title ?? key, `${id}.columns[${idx}].label`, 80),
          ...(align === undefined ? {} : { align }),
          ...(typeof col.sortable === "boolean" ? { sortable: col.sortable } : {}),
        };
      });
      let rows: Record<string, JsonValue>[] | undefined;
      let rowsBind = cleanOptionalPath(raw.rowsBind ?? raw.rowsPath ?? raw.bind);
      if (raw.rows !== undefined) {
        if (typeof raw.rows === "string" && rowsBind === undefined) {
          rowsBind = cleanOptionalPath(raw.rows);
        } else {
          if (!Array.isArray(raw.rows) || raw.rows.length > 200) {
            throw new Error(`Table '${id}' rows must be an array of at most 200 items or a dataModel path in rowsBind`);
          }
          rows = raw.rows.map((row) => {
            const safe = sanitizeJsonValue(row, 0);
            if (!isPlainObject(safe)) throw new Error(`Table '${id}' rows must be objects`);
            return safe as Record<string, JsonValue>;
          });
        }
      }
      const maxRows =
        typeof raw.maxRows === "number" && Number.isInteger(raw.maxRows) && raw.maxRows >= 1 && raw.maxRows <= 200
          ? raw.maxRows
          : undefined;
      const emptyText = cleanOptionalString(raw.emptyText, 160);
      return {
        id,
        type: "Table",
        columns,
        ...(rows === undefined ? {} : { rows }),
        ...(rowsBind === undefined ? {} : { rowsBind }),
        ...(typeof raw.searchable === "boolean" ? { searchable: raw.searchable } : {}),
        ...(maxRows === undefined ? {} : { maxRows }),
        ...(emptyText === undefined ? {} : { emptyText }),
      };
    }
    case "Chart": {
      const chartType =
        raw.chartType === "bar" || raw.chartType === "line" || raw.chartType === "pie"
          ? raw.chartType
          : "bar";
      const title = cleanOptionalString(raw.title, 120);
      let data: A2uiChartDatum[] | undefined;
      let dataBind = cleanOptionalPath(raw.dataBind ?? raw.dataPath ?? raw.bind);
      const rawData = raw.data !== undefined ? raw.data : raw.series;
      if (rawData !== undefined) {
        if (typeof rawData === "string" && dataBind === undefined) {
          dataBind = cleanOptionalPath(rawData);
        } else {
          if (!Array.isArray(rawData) || rawData.length > 60) {
            throw new Error(`Chart '${id}' data must be an array of at most 60 points or a dataModel path in dataBind`);
          }
          data = rawData.map((point, idx) => {
            if (!isPlainObject(point)) throw new Error(`Chart '${id}' point ${idx} must be an object`);
            const numeric = typeof point.value === "number" ? point.value : Number(point.value);
            if (!Number.isFinite(numeric)) {
              throw new Error(`Chart '${id}' point ${idx} must have a finite numeric value`);
            }
            const tone = normalizeTone(point.tone);
            return {
              label: requiredString(point.label ?? point.name, `${id}.data[${idx}].label`, 80),
              value: numeric,
              ...(tone === undefined ? {} : { tone }),
            };
          });
        }
      }
      const labelKey = cleanOptionalString(raw.labelKey, 64);
      const valueKey = cleanOptionalString(raw.valueKey, 64);
      const unit = cleanOptionalString(raw.unit, 32);
      const height =
        typeof raw.height === "number" && Number.isFinite(raw.height) && raw.height >= 100 && raw.height <= 420
          ? Math.round(raw.height)
          : undefined;
      return {
        id,
        type: "Chart",
        chartType,
        ...(title === undefined ? {} : { title }),
        ...(data === undefined ? {} : { data }),
        ...(dataBind === undefined ? {} : { dataBind }),
        ...(labelKey === undefined ? {} : { labelKey }),
        ...(valueKey === undefined ? {} : { valueKey }),
        ...(unit === undefined ? {} : { unit }),
        ...(height === undefined ? {} : { height }),
      };
    }
    case "TextField": {
      const inputType =
        raw.inputType === "text" ||
        raw.inputType === "number" ||
        raw.inputType === "email" ||
        raw.inputType === "url"
          ? raw.inputType
          : undefined;
      const placeholder = cleanOptionalString(raw.placeholder, 160);
      const helperText = cleanOptionalString(raw.helperText, 240);
      return {
        id,
        type: "TextField",
        label: requiredString(raw.label, `${id}.label`, 120),
        bind: requiredPath(raw.bind ?? raw.path, `${id}.bind`),
        ...(placeholder === undefined ? {} : { placeholder }),
        ...(typeof raw.multiline === "boolean" ? { multiline: raw.multiline } : {}),
        ...(inputType === undefined ? {} : { inputType }),
        ...(helperText === undefined ? {} : { helperText }),
      };
    }
    case "Select": {
      if (!Array.isArray(raw.options) || raw.options.length === 0 || raw.options.length > 100) {
        throw new Error(`Select '${id}' requires 1 to 100 options`);
      }
      const options: A2uiSelectOption[] = raw.options.map((opt, idx) => {
        if (typeof opt === "string" && opt.trim().length > 0) {
          const clean = opt.trim().slice(0, 160);
          return { value: clean, label: clean };
        }
        if (!isPlainObject(opt)) throw new Error(`Select '${id}' option ${idx} must be an object or string`);
        const value = requiredString(opt.value, `${id}.options[${idx}].value`, 160);
        return {
          value,
          label: requiredString(opt.label ?? value, `${id}.options[${idx}].label`, 160),
        };
      });
      const placeholder = cleanOptionalString(raw.placeholder, 160);
      return {
        id,
        type: "Select",
        label: requiredString(raw.label, `${id}.label`, 120),
        bind: requiredPath(raw.bind ?? raw.path, `${id}.bind`),
        options,
        ...(placeholder === undefined ? {} : { placeholder }),
      };
    }
    case "Checkbox":
    case "Toggle": {
      const description = cleanOptionalString(raw.description, 240);
      return {
        id,
        type: componentType,
        label: requiredString(raw.label, `${id}.label`, 120),
        bind: requiredPath(raw.bind ?? raw.path, `${id}.bind`),
        ...(description === undefined ? {} : { description }),
      };
    }
    case "Slider": {
      const min = typeof raw.min === "number" && Number.isFinite(raw.min) ? raw.min : 0;
      const max = typeof raw.max === "number" && Number.isFinite(raw.max) ? raw.max : 100;
      if (max <= min) {
        throw new Error(`Slider '${id}' requires max > min`);
      }
      const step =
        typeof raw.step === "number" && Number.isFinite(raw.step) && raw.step > 0 ? raw.step : undefined;
      const unit = cleanOptionalString(raw.unit, 32);
      return {
        id,
        type: "Slider",
        label: requiredString(raw.label, `${id}.label`, 120),
        bind: requiredPath(raw.bind ?? raw.path, `${id}.bind`),
        min,
        max,
        ...(step === undefined ? {} : { step }),
        ...(unit === undefined ? {} : { unit }),
      };
    }
    case "Button": {
      const variant =
        raw.variant === "primary" ||
        raw.variant === "secondary" ||
        raw.variant === "ghost" ||
        raw.variant === "danger"
          ? raw.variant
          : undefined;
      let payload: Record<string, JsonValue> | undefined;
      if (raw.payload !== undefined) {
        const safe = sanitizeJsonValue(raw.payload, 0);
        if (!isPlainObject(safe)) throw new Error(`Button '${id}' payload must be an object`);
        payload = safe as Record<string, JsonValue>;
      }
      const disabledBind = cleanOptionalPath(raw.disabledBind);
      const once =
        typeof raw.once === "boolean"
          ? raw.once
          : raw.submitMode === "once"
            ? true
            : raw.submitMode === "repeatable"
              ? false
              : undefined;
      const label = requiredString(raw.label, `${id}.label`, 80);
      const action = requiredString(raw.action ?? id, `${id}.action`, 80);
      return {
        id,
        type: "Button",
        label,
        action,
        ...(variant === undefined ? {} : { variant }),
        ...(payload === undefined ? {} : { payload }),
        ...(disabledBind === undefined ? {} : { disabledBind }),
        ...(once === undefined ? {} : { once }),
      };
    }
  }
}

function validateChildIds(raw: unknown, field: string): readonly string[] {
  if (!Array.isArray(raw)) {
    throw new Error(`${field} must be an array of component ids`);
  }
  if (raw.length > 64) {
    throw new Error(`${field} exceeds 64 direct children`);
  }
  return raw.map((item, idx) => requiredId(item, `${field}[${idx}]`));
}

function sanitizeJsonValue(value: unknown, depth: number): JsonValue {
  if (depth > 12) {
    throw new Error("A2UI data exceeds maximum nesting depth");
  }
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("A2UI data cannot contain non-finite numbers");
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 500) throw new Error("A2UI data array exceeds 500 elements");
    return value.map((item) => sanitizeJsonValue(item, depth + 1));
  }
  if (isPlainObject(value)) {
    const out: Record<string, JsonValue> = {};
    const keys = Object.keys(value);
    if (keys.length > 200) throw new Error("A2UI data object exceeds 200 keys");
    for (const key of keys) {
      if (FORBIDDEN_PATH_SEGMENTS.has(key)) {
        throw new Error(`Forbidden key in A2UI data: ${key}`);
      }
      const child = value[key];
      if (child !== undefined) {
        out[key] = sanitizeJsonValue(child, depth + 1);
      }
    }
    return out;
  }
  throw new Error("A2UI data must contain valid JSON values");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredId(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(`${field} must be a non-empty string`);
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > 96 || !/^[A-Za-z0-9._:-]+$/.test(cleaned)) {
    throw new Error(`${field} must be a valid identifier`);
  }
  return cleaned;
}

function cleanOptionalId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.trim();
  if (!cleaned) return undefined;
  return requiredId(cleaned, "id");
}

function cleanId(value: unknown, fallback: string): string {
  return cleanOptionalId(value) ?? fallback;
}

function requiredString(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${field} must not be empty`);
  return trimmed.slice(0, maxLength);
}

function cleanOptionalString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : undefined;
}

function requiredPath(value: unknown, field: string): string {
  const path = cleanOptionalPath(value);
  if (!path) throw new Error(`${field} must be a valid data binding path`);
  return path;
}

function cleanOptionalPath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 256) return undefined;
  parseA2uiPathSegments(trimmed);
  return trimmed;
}

function normalizeTone(value: unknown): A2uiTone | undefined {
  return value === "neutral" ||
    value === "accent" ||
    value === "positive" ||
    value === "warning" ||
    value === "danger"
    ? value
    : undefined;
}

function normalizeGap(value: unknown): "xs" | "sm" | "md" | "lg" | undefined {
  return value === "xs" || value === "sm" || value === "md" || value === "lg" ? value : undefined;
}

function normalizeAlign(value: unknown): "start" | "center" | "end" | "stretch" | undefined {
  return value === "start" || value === "center" || value === "end" || value === "stretch"
    ? value
    : undefined;
}

function normalizeJustify(value: unknown): "start" | "center" | "end" | "between" | undefined {
  return value === "start" || value === "center" || value === "end" || value === "between"
    ? value
    : undefined;
}

function formatScalar(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}
