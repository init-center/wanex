import { describe, expect, it } from "vite-plus/test";
import {
  A2UI_CATALOG_ID,
  A2UI_MEDIA_TYPE,
  A2UI_PROTOCOL_VERSION,
  extractA2uiSummaryEntries,
  formatA2uiActionSubmission,
  formatA2uiTextFallback,
  interpolateA2uiText,
  isA2uiMediaType,
  normalizeA2uiCardInput,
  parseA2uiCardDocument,
  resolveA2uiDataPath,
  setA2uiDataPath,
} from "../src/ui-cards/a2ui.js";
import { extractSubmittedCardKeys, parseCardActionMessage } from "../src/ui-cards/card-action.js";

describe("A2UI 1.0 schema, data binding, and fallback", () => {
  it("normalizes canonical A2UI 1.0 message streams into a validated card document", () => {
    const doc = normalizeA2uiCardInput({
      messages: [
        {
          version: "1.0",
          createSurface: {
            surfaceId: "budget-calc",
            catalogId: A2UI_CATALOG_ID,
            title: "Cloud Cost Estimator",
            subtitle: "Adjust monthly spend",
            rootId: "root",
          },
        },
        {
          version: "1.0",
          updateComponents: {
            surfaceId: "budget-calc",
            components: [
              { id: "root", type: "Column", children: ["summary", "budget", "submit"] },
              {
                id: "summary",
                type: "Metric",
                label: "Monthly Budget",
                bind: "/form/budget",
                unit: "USD",
              },
              {
                id: "budget",
                type: "Slider",
                label: "Budget",
                bind: "/form/budget",
                min: 100,
                max: 5000,
                step: 100,
                unit: "USD",
              },
              {
                id: "submit",
                type: "Button",
                label: "Apply Budget",
                action: "apply_budget",
                variant: "primary",
              },
            ],
          },
        },
        {
          version: "1.0",
          updateDataModel: {
            surfaceId: "budget-calc",
            path: "/form/budget",
            value: 1200,
          },
        },
      ],
    });

    expect(doc.version).toBe(A2UI_PROTOCOL_VERSION);
    expect(doc.catalogId).toBe(A2UI_CATALOG_ID);
    expect(doc.surfaceId).toBe("budget-calc");
    expect(doc.title).toBe("Cloud Cost Estimator");
    expect(doc.components).toHaveLength(4);
    expect(resolveA2uiDataPath(doc.dataModel, "/form/budget")).toBe(1200);
    expect(resolveA2uiDataPath(doc.dataModel, "@form.budget")).toBe(1200);

    const reparsed = parseA2uiCardDocument(JSON.stringify(doc));
    expect(reparsed.surfaceId).toBe("budget-calc");
    expect(reparsed.title).toBe("Cloud Cost Estimator");
  });

  it("normalizes shorthand input and produces deterministic text fallback", () => {
    const doc = normalizeA2uiCardInput({
      title: "Plan Comparison",
      subtitle: "Starter vs Pro",
      components: [
        { id: "root", type: "Stack", children: ["intro", "tbl", "btn"] },
        { id: "intro", type: "Text", text: "Selected tier: {{selection.tier}}" },
        {
          id: "tbl",
          type: "Table",
          columns: [
            { key: "plan", label: "Plan" },
            { key: "price", label: "Price" },
          ],
          rows: [
            { plan: "Starter", price: "$19" },
            { plan: "Pro", price: "$49" },
          ],
        },
        { id: "btn", type: "Button", label: "Confirm", action: "confirm" },
      ],
      dataModel: { selection: { tier: "Pro" } },
    });

    expect(doc.messages).toHaveLength(3);
    const fallback = formatA2uiTextFallback(doc);
    expect(fallback).toContain("Plan Comparison");
    expect(fallback).toContain("Selected tier: Pro");
    expect(fallback).toContain("Plan | Price");
    expect(fallback).toContain("Starter | $19");
    expect(fallback).toContain("[Action: Confirm]");
  });

  it("supports immutable nested data path updates and interpolation", () => {
    const base = { form: { seats: 5, region: "us-east" } };
    const next = setA2uiDataPath(base, "@form.seats", 12);
    expect(resolveA2uiDataPath(base, "/form/seats")).toBe(5);
    expect(resolveA2uiDataPath(next, "/form/seats")).toBe(12);
    expect(interpolateA2uiText("{{form.seats}} seats in {{/form/region}}", next)).toBe(
      "12 seats in us-east",
    );
  });

  it("rejects unknown component types, cycles, prototype pollution, and missing children", () => {
    expect(() =>
      normalizeA2uiCardInput({
        title: "Bad",
        components: [{ id: "root", type: "Script", code: "alert(1)" }],
      }),
    ).toThrow(/Unsupported A2UI component type/);

    expect(() =>
      normalizeA2uiCardInput({
        title: "Cycle",
        components: [
          { id: "a", type: "Stack", children: ["b"] },
          { id: "b", type: "Stack", children: ["a"] },
        ],
      }),
    ).toThrow(/cycle/i);

    expect(() =>
      normalizeA2uiCardInput({
        title: "Missing child",
        components: [{ id: "root", type: "Stack", children: ["ghost"] }],
      }),
    ).toThrow(/missing child/i);

    expect(() => setA2uiDataPath({}, "/__proto__/polluted", true)).toThrow(/Forbidden/);
  });

  it("formats bounded structured action submissions and recognizes A2UI media types", () => {
    expect(isA2uiMediaType(A2UI_MEDIA_TYPE)).toBe(true);
    expect(isA2uiMediaType(`${A2UI_MEDIA_TYPE}; charset=utf-8`)).toBe(true);
    expect(isA2uiMediaType("application/json")).toBe(false);

    const text = formatA2uiActionSubmission({
      cardTitle: "Release Checklist",
      surfaceId: "release-1",
      action: "approve_release",
      buttonLabel: "Ship v2",
      payload: { target: "prod" },
      dataModel: { dryRun: false },
    });
    expect(text).toContain("[Card Action: Release Checklist · Ship v2]");
    expect(text).toContain('"action":"approve_release"');
    expect(text).toContain('"dryRun":false');
  });

  it("canonicalizes common LLM aliases (componentId, path->bind, rows/data binding strings, string Select options)", () => {
    const doc = normalizeA2uiCardInput({
      title: "Cloud Cost Estimator",
      components: [
        { id: "root", type: "Column", children: ["metric", "tabs", "slider", "tier", "btn"] },
        { id: "metric", type: "Metric", label: "Nodes", value: "@cost.nodes" },
        {
          id: "tabs",
          type: "Tabs",
          tabs: [
            { label: "Regions", componentId: "tbl" },
            { label: "Chart", componentId: "chart" },
          ],
        },
        {
          id: "tbl",
          type: "Table",
          columns: [{ key: "region", title: "Region" }],
          rows: "/table/regions",
        },
        {
          id: "chart",
          type: "Chart",
          chartType: "bar",
          data: "@chart.points",
        },
        { id: "slider", type: "Slider", label: "Nodes", path: "/cost/nodes", min: 1, max: 10 },
        {
          id: "tier",
          type: "Select",
          label: "Tier",
          path: "/cost/tier",
          options: ["Standard", "Enterprise"],
        },
        { id: "btn", type: "Button", label: "Confirm" },
      ],
      dataModel: {
        cost: { nodes: 4, tier: "Standard" },
        table: { regions: [{ region: "cn-shenzhen" }] },
        chart: { points: [{ label: "SZ", value: 12 }] },
      },
    });

    const byId = new Map(doc.components.map((c) => [c.id, c]));
    expect(byId.get("metric")).toMatchObject({ bind: "@cost.nodes" });
    expect(byId.get("tabs")).toMatchObject({
      tabs: [
        { id: "tbl", label: "Regions", childId: "tbl" },
        { id: "chart", label: "Chart", childId: "chart" },
      ],
    });
    expect(byId.get("tbl")).toMatchObject({ rowsBind: "/table/regions" });
    expect(byId.get("chart")).toMatchObject({ dataBind: "@chart.points" });
    expect(byId.get("slider")).toMatchObject({ bind: "/cost/nodes" });
    expect(byId.get("tier")).toMatchObject({
      bind: "/cost/tier",
      options: [
        { value: "Standard", label: "Standard" },
        { value: "Enterprise", label: "Enterprise" },
      ],
    });
    expect(byId.get("btn")).toMatchObject({ action: "btn" });
  });

  it("reports all component validation errors in a single batch instead of failing one by one", () => {
    let message = "";
    try {
      normalizeA2uiCardInput({
        title: "Broken",
        components: [
          { id: "root", type: "Column", children: ["bad1", "bad2", "bad3"] },
          { id: "bad1", type: "Slider", label: "S", min: 10, max: 5, bind: "/a" },
          { id: "bad2", type: "Select", label: "Sel", bind: "/b", options: [] },
          { id: "bad3", type: "UnknownWidget" },
        ],
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("3 issues");
    expect(message).toContain("max > min");
    expect(message).toContain("1 to 100 options");
    expect(message).toContain("Unsupported A2UI component type");
  });

  it("supports Button once/submitMode, human summary extraction, card action parsing, and durable submitted keys", () => {
    const doc = normalizeA2uiCardInput({
      title: "云服务器成本评估器",
      components: [
        { id: "root", type: "Column", children: ["nodes", "tier", "ha", "confirm"] },
        { id: "nodes", type: "Slider", label: "节点数", bind: "/form/nodes", min: 1, max: 10, unit: "台" },
        {
          id: "tier",
          type: "Select",
          label: "配置档位",
          bind: "/form/tier",
          options: [
            { value: "standard", label: "Standard · 2C4G" },
            { value: "enterprise", label: "Enterprise · 4C16G" },
          ],
        },
        { id: "ha", type: "Toggle", label: "多可用区部署", bind: "/form/ha" },
        { id: "confirm", type: "Button", label: "确认方案", action: "confirm_plan", submitMode: "once" },
      ],
      dataModel: { form: { nodes: 4, tier: "enterprise", ha: true } },
    });

    const btn = doc.components.find((c) => c.id === "confirm");
    expect(btn).toMatchObject({ once: true });

    const summary = extractA2uiSummaryEntries(doc, doc.dataModel, { yes: "开启", no: "关闭" });
    expect(summary).toEqual([
      { label: "节点数", value: "4 台" },
      { label: "配置档位", value: "Enterprise · 4C16G" },
      { label: "多可用区部署", value: "开启" },
    ]);

    const submitted = formatA2uiActionSubmission({
      cardTitle: doc.title,
      surfaceId: doc.surfaceId,
      resourceId: "res_cloud_1",
      action: "confirm_plan",
      buttonLabel: "确认方案",
      once: true,
      summary,
      dataModel: doc.dataModel,
    });

    const parsed = parseCardActionMessage(submitted);
    expect(parsed).toEqual({
      protocol: "a2ui",
      title: "云服务器成本评估器",
      actionLabel: "确认方案",
      resourceId: "res_cloud_1",
      surfaceId: doc.surfaceId,
      once: true,
      fields: summary,
    });

    const keys = extractSubmittedCardKeys([submitted, "ordinary user prompt"]);
    expect(keys.has("resource:res_cloud_1")).toBe(true);

    const htmlParsed = parseCardActionMessage(
      '[HTML Card Action: Wave Lab · apply_wave]\n{"action":"apply_wave","payload":{"freq":440}}',
    );
    expect(htmlParsed).toMatchObject({
      protocol: "html-artifact",
      title: "Wave Lab",
      actionLabel: "apply_wave",
      fields: [{ label: "freq", value: "440" }],
    });
  });
});
