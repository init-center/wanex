import {
  A2UI_CATALOG_ID,
  A2UI_COMPONENT_TYPES,
  A2UI_MEDIA_TYPE,
  A2UI_PROTOCOL_VERSION,
  formatA2uiTextFallback,
  normalizeA2uiCardInput,
} from "@wanex/assistant/ui-cards";
import {
  createToolRuntimeBinding,
  jsonToolResultContent,
  type ToolDefinition,
} from "@wanex/runtime/tools";

export const RENDER_UI_CARD_TOOL = "render_ui_card";
export const RENDER_UI_CARD_IMPLEMENTATION = "wanex.assistant.ui-cards.render";

export function createRenderUiCardTool(): ToolDefinition {
  return {
    name: RENDER_UI_CARD_TOOL,
    description:
      `Render an interactive A2UI ${A2UI_PROTOCOL_VERSION} declarative card (catalog: ${A2UI_CATALOG_ID}) directly inside the conversation using native Lunar components. ` +
      `Prefer shorthand { title, subtitle?, rootId?, components, dataModel? } (or canonical A2UI 'messages'). ` +
      `Exact component schemas:\n` +
      `- Stack/Row/Column: { id, type, direction?, gap?: "xs"|"sm"|"md"|"lg", wrap?, children: string[] }\n` +
      `- Grid: { id, type: "Grid", columns?: 1..4, gap?, children: string[] }\n` +
      `- Card: { id, type: "Card", title?, subtitle?, tone?, children: string[] }\n` +
      `- Tabs: { id, type: "Tabs", bind?, defaultTab?, tabs: [{ id, label, childId }] }\n` +
      `- Divider: { id, type: "Divider", label? }\n` +
      `- Text: { id, type: "Text", text?, bind?, variant?: "body"|"heading"|"subheading"|"caption"|"code"|"muted", tone? }\n` +
      `- Metric: { id, type: "Metric", label, value?, bind?, unit?, delta?, deltaTone?, caption? }\n` +
      `- Badge: { id, type: "Badge", label?, bind?, tone?: "neutral"|"accent"|"positive"|"warning"|"danger" }\n` +
      `- Table: { id, type: "Table", columns: [{ key, label, align?, sortable? }], rows?: object[], rowsBind?: string, searchable?, maxRows? }\n` +
      `- Chart: { id, type: "Chart", chartType: "bar"|"line"|"pie", title?, data?: [{ label, value, tone? }], dataBind?: string, unit?, height? }\n` +
      `- TextField: { id, type: "TextField", label, bind, placeholder?, multiline?, inputType?, helperText? }\n` +
      `- Select: { id, type: "Select", label, bind, options: [{ value, label }], placeholder? }\n` +
      `- Checkbox/Toggle: { id, type, label, bind, description? }\n` +
      `- Slider: { id, type: "Slider", label, bind, min, max, step?, unit? }\n` +
      `- Button: { id, type: "Button", label, action, variant?: "primary"|"secondary"|"ghost"|"danger", once?: boolean, payload?, disabledBind? } (set once: true on confirm/decision/submit buttons so the card locks after one confirmation; omit or set once: false for repeatable actions)\n` +
      `Bindings use JSON pointer ('/form/nodes') or '@form.nodes'; Text supports '{{form.nodes}}' interpolation. Note: A2UI bindings are reactive value links, not arbitrary JS formulas (use create_html_artifact if live custom math formulas/Canvas are needed).`,
    risk: "read_only",
    idempotent: true,
    concurrency: "parallel_safe",
    resultMode: "immediate",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        title: { type: "string", minLength: 1, maxLength: 160 },
        subtitle: { type: "string", maxLength: 280 },
        surfaceId: { type: "string", minLength: 1, maxLength: 96 },
        rootId: { type: "string", minLength: 1, maxLength: 96 },
        messages: {
          type: "array",
          minItems: 1,
          maxItems: 64,
          items: { type: "object" },
        },
        components: {
          type: "array",
          minItems: 1,
          maxItems: 200,
          items: {
            type: "object",
            required: ["id", "type"],
            properties: {
              id: { type: "string", minLength: 1, maxLength: 96 },
              type: { type: "string", enum: [...A2UI_COMPONENT_TYPES] },
              children: { type: "array", items: { type: "string" } },
              columns: { description: "Grid column count (1..4) or Table columns [{ key, label, align?, sortable? }]" },
              tabs: {
                type: "array",
                items: {
                  type: "object",
                  required: ["id", "label", "childId"],
                  properties: {
                    id: { type: "string" },
                    label: { type: "string" },
                    childId: { type: "string" },
                  },
                },
              },
              label: { type: "string" },
              title: { type: "string" },
              subtitle: { type: "string" },
              text: { type: "string" },
              value: {},
              bind: { type: "string", description: "DataModel binding path, e.g. '/form/nodes' or '@form.nodes'" },
              rows: { type: "array", items: { type: "object" } },
              rowsBind: { type: "string" },
              searchable: { type: "boolean" },
              chartType: { type: "string", enum: ["bar", "line", "pie"] },
              data: { type: "array", items: { type: "object" } },
              dataBind: { type: "string" },
              options: { type: "array" },
              min: { type: "number" },
              max: { type: "number" },
              step: { type: "number" },
              unit: { type: "string" },
              delta: { type: "string" },
              tone: { type: "string", enum: ["neutral", "accent", "positive", "warning", "danger"] },
              variant: { type: "string" },
              action: { type: "string" },
              once: { type: "boolean", description: "True to lock a confirm/decision card after one submission" },
              payload: { type: "object" },
            },
          },
        },
        dataModel: { type: "object" },
      },
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: RENDER_UI_CARD_IMPLEMENTATION,
      implementationRevision: "1",
    }),
    async invoke(invocation) {
      if (invocation.signal?.aborted) {
        throw new Error("UI card rendering cancelled");
      }
      const document = normalizeA2uiCardInput(invocation.input);
      const serialized = JSON.stringify(document);
      const content = new TextEncoder().encode(serialized);
      const published = await invocation.resources.publish({
        kind: "artifact",
        mediaType: A2UI_MEDIA_TYPE,
        label: document.title,
        content,
      });
      const textFallback = formatA2uiTextFallback(document);
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: [
          published,
          ...jsonToolResultContent({
            card: {
              protocol: "a2ui",
              version: document.version,
              catalogId: document.catalogId,
              surfaceId: document.surfaceId,
              title: document.title,
              componentCount: document.components.length,
              resourceId: published.resourceId,
              sha256: published.sha256,
              sizeBytes: published.sizeBytes,
            },
            textFallback: textFallback.slice(0, 2_000),
          }),
        ],
      };
    },
  };
}
