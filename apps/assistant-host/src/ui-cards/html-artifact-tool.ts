import {
  HTML_ARTIFACT_MAX_BYTES,
  HTML_ARTIFACT_MEDIA_TYPE,
  formatHtmlArtifactTextFallback,
  validateHtmlArtifactInput,
} from "@wanex/assistant/ui-cards";
import {
  createToolRuntimeBinding,
  jsonToolResultContent,
  type ToolDefinition,
} from "@wanex/runtime/tools";

export const CREATE_HTML_ARTIFACT_TOOL = "create_html_artifact";
export const CREATE_HTML_ARTIFACT_IMPLEMENTATION = "wanex.assistant.ui-cards.html-artifact";

export function createHtmlArtifactTool(): ToolDefinition {
  return {
    name: CREATE_HTML_ARTIFACT_TOOL,
    description:
      `Create a self-contained, zero-network sandboxed HTML Artifact card (≤ ${HTML_ARTIFACT_MAX_BYTES / 1024} KiB) rendered seamlessly as a single frameless card in the conversation, right Workbench pane, or floating desktop card. ` +
      `Prefer render_ui_card (A2UI 1.0) for standard forms, tables, metrics, and simple charts. ` +
      `Use create_html_artifact for bespoke interactive Canvas/SVG visualizations, physics/algorithm demos, editorial diagrams, or custom mini-tools. ` +
      `Visual craft rules: the host already provides the outer card shell—do NOT draw an extra outer page frame or redundant window chrome; give body generous padding (e.g. 22px 24px), clean editorial typography (optional small uppercase eyebrow + crisp title + concise lead), soft nested sub-cards using var(--surface) and var(--line), and harmonious data colors var(--c-1)..var(--c-5) alongside var(--bg), var(--text), var(--text-2), var(--accent). ` +
      `External network requests are blocked by CSP; call optional window.wanexCard.emit(action, payload) to send explicit user actions back to the conversation.`,
    risk: "read_only",
    idempotent: true,
    concurrency: "parallel_safe",
    resultMode: "immediate",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["title", "html"],
      properties: {
        title: { type: "string", minLength: 1, maxLength: 160 },
        subtitle: { type: "string", maxLength: 280 },
        html: { type: "string", minLength: 1, maxLength: HTML_ARTIFACT_MAX_BYTES },
      },
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: CREATE_HTML_ARTIFACT_IMPLEMENTATION,
      implementationRevision: "1",
    }),
    async invoke(invocation) {
      if (invocation.signal?.aborted) {
        throw new Error("HTML artifact creation cancelled");
      }
      const validated = validateHtmlArtifactInput(invocation.input);
      const content = new TextEncoder().encode(validated.html);
      const published = await invocation.resources.publish({
        kind: "artifact",
        mediaType: HTML_ARTIFACT_MEDIA_TYPE,
        label: validated.title,
        content,
      });
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: [
          published,
          ...jsonToolResultContent({
            card: {
              protocol: "html-artifact",
              title: validated.title,
              ...(validated.subtitle === undefined ? {} : { subtitle: validated.subtitle }),
              resourceId: published.resourceId,
              sha256: published.sha256,
              sizeBytes: published.sizeBytes,
            },
            textFallback: formatHtmlArtifactTextFallback(validated.title, validated.html),
          }),
        ],
      };
    },
  };
}
