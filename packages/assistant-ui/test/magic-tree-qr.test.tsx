// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { MagicTreeQr, QrCode } from "../src/ui/primitives/magic-tree-qr.js";
import { encodeQrMatrix, encodeQrRoundedSvg } from "../src/ui/primitives/qr-svg.js";
import {
  TREE_QR_PALETTES,
  buildTreeQrScene,
  contrastRatio,
  pickRandomTreePalette,
} from "../src/ui/primitives/tree-qr-scene.js";

let root: Root | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function createMockWebGpu(): {
  readonly navigatorGpu: {
    readonly requestAdapter: ReturnType<typeof vi.fn>;
    readonly getPreferredCanvasFormat: ReturnType<typeof vi.fn>;
  };
  readonly canvasContext: {
    readonly configure: ReturnType<typeof vi.fn>;
    readonly getCurrentTexture: ReturnType<typeof vi.fn>;
    readonly unconfigure: ReturnType<typeof vi.fn>;
  };
  readonly deviceDestroy: ReturnType<typeof vi.fn>;
  readonly bufferDestroy: ReturnType<typeof vi.fn>;
  readonly submit: ReturnType<typeof vi.fn>;
} {
  const bufferDestroy = vi.fn();
  const textureDestroy = vi.fn();
  const deviceDestroy = vi.fn();
  const submit = vi.fn();
  const passEncoder = {
    setPipeline: vi.fn(),
    setBindGroup: vi.fn(),
    draw: vi.fn(),
    end: vi.fn(),
  };
  const device = {
    queue: {
      writeBuffer: vi.fn(),
      submit,
    },
    createBuffer: vi.fn(() => ({ destroy: bufferDestroy })),
    createTexture: vi.fn(() => ({ createView: vi.fn(() => ({})), destroy: textureDestroy })),
    createShaderModule: vi.fn(() => ({})),
    createBindGroupLayout: vi.fn(() => ({})),
    createPipelineLayout: vi.fn(() => ({})),
    createBindGroup: vi.fn(() => ({})),
    createRenderPipeline: vi.fn(() => ({})),
    createCommandEncoder: vi.fn(() => ({
      beginRenderPass: vi.fn(() => passEncoder),
      finish: vi.fn(() => ({})),
    })),
    pushErrorScope: vi.fn(),
    popErrorScope: vi.fn(async () => null),
    destroy: deviceDestroy,
  };
  const canvasContext = {
    configure: vi.fn(),
    getCurrentTexture: vi.fn(() => ({ createView: vi.fn(() => ({})), destroy: vi.fn() })),
    unconfigure: vi.fn(),
  };
  const navigatorGpu = {
    requestAdapter: vi.fn(async () => ({ requestDevice: vi.fn(async () => device) })),
    getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
  };
  return { navigatorGpu, canvasContext, deviceDestroy, bufferDestroy, submit };
}

function createMockWebGl2(): {
  readonly gl: Record<string, unknown>;
  readonly deleteProgram: ReturnType<typeof vi.fn>;
  readonly drawArraysInstanced: ReturnType<typeof vi.fn>;
} {
  const deleteProgram = vi.fn();
  const drawArraysInstanced = vi.fn();
  const gl: Record<string, unknown> = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    TRIANGLES: 0x0004,
    DEPTH_TEST: 0x0b71,
    LESS: 0x0201,
    LEQUAL: 0x0203,
    BLEND: 0x0be2,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({})),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteProgram,
    createBuffer: vi.fn(() => ({})),
    deleteBuffer: vi.fn(),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    createVertexArray: vi.fn(() => ({})),
    deleteVertexArray: vi.fn(),
    bindVertexArray: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    vertexAttribDivisor: vi.fn(),
    getUniformLocation: vi.fn(() => ({})),
    useProgram: vi.fn(),
    uniform4f: vi.fn(),
    uniform3fv: vi.fn(),
    viewport: vi.fn(),
    enable: vi.fn(),
    disable: vi.fn(),
    depthFunc: vi.fn(),
    depthMask: vi.fn(),
    blendFunc: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    drawArraysInstanced,
  };
  return { gl, deleteProgram, drawArraysInstanced };
}

async function flushGpuInit(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await vi.dynamicImportSettled();
    await Promise.resolve();
  }
}

describe("Phase 2074/2075: MagicTreeQr botanical geometry, 4-season palettes, rounded SVG, and GPU detection", () => {
  it("builds exact 1:1 QR dark/light courtyard parity across short and long URLs", () => {
    const payloads = [
      "https://q.qq.com/qqbot/openclaw/login.html",
      "https://t.me/wanex_demo_bot?start=pairtoken123",
      `https://open.example.com/oauth/authorize?client_id=wanex&state=${"z".repeat(160)}`,
    ];
    for (const payload of payloads) {
      const matrix = encodeQrMatrix(payload);
      const scene = buildTreeQrScene(matrix, 42);
      expect(scene.gridSize).toBe(matrix.size);
      expect(scene.blockCount).toBe(matrix.size * matrix.size);
      expect(scene.branchCount).toBeGreaterThan(60);
      expect(scene.flowerCount).toBeGreaterThan(1500);
      expect(scene.fallingPetalCount).toBe(24);
      expect(scene.grassCount).toBeGreaterThan(500);
      expect(scene.rainCount).toBe(420);
      expect(scene.butterflyCount).toBe(14);

      for (let i = 0; i < scene.blockCount; i += 1) {
        const col = scene.blocks[i * 4]!;
        const row = scene.blocks[i * 4 + 1]!;
        const kind = scene.blocks[i * 4 + 2]!;
        const dark = matrix.modules[row]![col] === 1;
        if (dark) {
          expect(kind === 1 || kind === 2).toBe(true);
        } else {
          expect(kind).toBe(0);
        }
      }
    }
  });

  it("ensures all 10 curated 4-season botanical palettes meet >= 4.5:1 flat-mode scannable contrast", () => {
    expect(TREE_QR_PALETTES).toHaveLength(10);
    const seasons = new Set(TREE_QR_PALETTES.map((p) => p.season));
    expect(seasons).toEqual(new Set(["spring", "summer", "autumn", "winter"]));
    for (const palette of TREE_QR_PALETTES) {
      const canopyContrast = contrastRatio(palette.flatDarkCanopy, palette.flatLightStone);
      const grassContrast = contrastRatio(palette.flatDarkGrass, palette.flatLightStone);
      expect(canopyContrast, `${palette.id} canopy contrast`).toBeGreaterThanOrEqual(4.5);
      expect(grassContrast, `${palette.id} grass contrast`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("picks across all 4 seasons without repeating back-to-back across consecutive opens", () => {
    const seenSeasons = new Set<string>();
    let previous = pickRandomTreePalette(() => 0.1);
    seenSeasons.add(previous.season);
    const rolls = [0.45, 0.65, 0.85, 0.15, 0.52, 0.72, 0.92, 0.25, 0.35, 0.62, 0.82, 0.05];
    for (const r of rolls) {
      const next = pickRandomTreePalette(() => r);
      expect(next.id).not.toBe(previous.id);
      seenSeasons.add(next.season);
      previous = next;
    }
    expect(seenSeasons).toEqual(new Set(["spring", "summer", "autumn", "winter"]));
  });

  it("encodes crisp rounded SVG QR codes with evenodd finder rings and data pills", async () => {
    const rounded = encodeQrRoundedSvg("https://q.qq.com/qqbot/openclaw/login.html", 2);
    expect(rounded.quietZone).toBe(2);
    expect(rounded.viewBoxSize).toBe(rounded.size + 4);
    expect(rounded.finderOuterPath.length).toBeGreaterThan(50);
    expect(rounded.finderInnerPath.length).toBeGreaterThan(30);
    expect(rounded.dataPath.length).toBeGreaterThan(200);

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<QrCode text="https://q.qq.com/qqbot/openclaw/login.html" label="QQ Portal" />);
    });
    const svg = host.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    const paths = svg!.querySelectorAll("path");
    expect(paths).toHaveLength(3);
    expect(paths[0]!.getAttribute("fill-rule")).toBe("evenodd");
  });

  it("falls back synchronously to rounded SVG when neither WebGPU nor WebGL2 is available", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MagicTreeQr text="https://weixin.qq.com/x/demo-qr" label="WeChat QR" />,
      );
    });
    const el = host.querySelector("[data-ui-magic-tree-qr]");
    expect(el).not.toBeNull();
    expect(el!.getAttribute("data-qr-backend")).toBe("svg");
    expect(el!.getAttribute("data-qr-mode")).toBe("flat");
    expect(el!.querySelector("svg path")).not.toBeNull();
    expect(el!.querySelector("[data-ui-qr-toggle-view]")).toBeNull();
  });

  it("prefers WebGPU when supported, auto-flattens after ~1s, halts idle GPU, toggles views, and disposes cleanly", async () => {
    vi.useFakeTimers();
    const mockGpu = createMockWebGpu();
    Object.defineProperty(navigator, "gpu", {
      value: mockGpu.navigatorGpu,
      configurable: true,
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((type: string) => {
      if (type === "webgpu") return mockGpu.canvasContext;
      return null;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext);

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MagicTreeQr
          text="https://weixin.qq.com/x/webgpu-qr"
          label="WeChat QR"
          autoFlattenDelayMs={1000}
          morphDurationMs={500}
          labels={{
            showTree: "点击变回一棵树",
            showFlat: "点击查看平面码",
            useClassic: "改用普通二维码",
            useTree: "切换立体树码",
          }}
        />,
      );
    });
    await act(async () => {
      await flushGpuInit();
    });

    const el = host.querySelector("[data-ui-magic-tree-qr]")!;
    expect(el.getAttribute("data-qr-backend")).toBe("webgpu");
    expect(el.getAttribute("data-qr-mode")).toBe("tree");
    expect(mockGpu.submit).toHaveBeenCalled();

    // Advance past auto-flatten delay -> targets flat mode
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_050);
    });
    expect(el.getAttribute("data-qr-mode")).toBe("flat");

    // Step animation past morph completion -> idle rAF loop stops (0% idle GPU)
    const beforeStep = rafCallbacks.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
      const lastCb = rafCallbacks[rafCallbacks.length - 1];
      lastCb?.(performance.now());
    });
    expect(rafCallbacks.length).toBe(beforeStep);
    expect(el.querySelector("[data-ui-qr-toggle-view]")?.textContent).toBe("点击变回一棵树");

    // Clicking toggle switches back to 3D tree
    await act(async () => {
      el.querySelector<HTMLButtonElement>("[data-ui-qr-toggle-view]")!.click();
    });
    expect(el.getAttribute("data-qr-mode")).toBe("tree");

    // Switching to classic standard QR disposes WebGPU device cleanly
    await act(async () => {
      el.querySelector<HTMLButtonElement>("[data-ui-qr-toggle-classic]")!.click();
    });
    expect(el.getAttribute("data-qr-mode")).toBe("classic");
    expect(el.getAttribute("data-qr-backend")).toBe("svg");
    expect(el.querySelector("svg path")).not.toBeNull();
    expect(mockGpu.deviceDestroy).toHaveBeenCalledTimes(1);
    expect(mockGpu.bufferDestroy).toHaveBeenCalled();

    // Switching back restores WebGPU and unmount disposes again
    await act(async () => {
      el.querySelector<HTMLButtonElement>("[data-ui-qr-toggle-classic]")!.click();
    });
    await act(async () => {
      await flushGpuInit();
    });
    expect(el.getAttribute("data-qr-backend")).toBe("webgpu");

    await act(async () => {
      root!.unmount();
    });
    root = undefined;
    expect(mockGpu.deviceDestroy).toHaveBeenCalledTimes(2);
    delete (navigator as { gpu?: unknown }).gpu;
  });

  it("falls back automatically to WebGL2 when WebGPU adapter is unavailable", async () => {
    Object.defineProperty(navigator, "gpu", {
      value: {
        requestAdapter: vi.fn(async () => null),
        getPreferredCanvasFormat: vi.fn(() => "bgra8unorm"),
      },
      configurable: true,
    });
    const mockGl = createMockWebGl2();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((type: string) => {
      if (type === "webgl2") return mockGl.gl;
      return null;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<MagicTreeQr text="https://t.me/wanex_bot?start=abc" label="TG QR" />);
    });
    await act(async () => {
      await flushGpuInit();
    });

    const el = host.querySelector("[data-ui-magic-tree-qr]")!;
    expect(el.getAttribute("data-qr-backend")).toBe("webgl2");
    expect(el.getAttribute("data-qr-mode")).toBe("tree");
    expect(mockGl.drawArraysInstanced).toHaveBeenCalled();

    await act(async () => {
      root!.unmount();
    });
    root = undefined;
    expect(mockGl.deleteProgram).toHaveBeenCalledTimes(7);
    delete (navigator as { gpu?: unknown }).gpu;
  });

  it("respects reduced-motion preference by skipping GPU initialization and rendering flat SVG directly", async () => {
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    const wrapper = document.createElement("div");
    wrapper.setAttribute("data-motion", "reduce");
    document.body.append(wrapper);
    root = createRoot(wrapper);

    await act(async () => {
      root!.render(<MagicTreeQr text="https://weixin.qq.com/x/reduced" label="WeChat QR" />);
    });

    const el = wrapper.querySelector("[data-ui-magic-tree-qr]")!;
    expect(el.getAttribute("data-qr-backend")).toBe("svg");
    expect(el.getAttribute("data-qr-mode")).toBe("flat");
    expect(getContextSpy).not.toHaveBeenCalled();
  });

  it("reacts to live runtime data-motion=reduce toggles by disposing GPU and switching to SVG", async () => {
    const mockGl = createMockWebGl2();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((type: string) => {
      if (type === "webgl2") return mockGl.gl;
      return null;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    const cancelRaf = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<MagicTreeQr text="https://weixin.qq.com/x/live-reduce" label="Live QR" />);
    });
    await act(async () => {
      await flushGpuInit();
    });
    const el = host.querySelector("[data-ui-magic-tree-qr]")!;
    expect(el.getAttribute("data-qr-backend")).toBe("webgl2");

    await act(async () => {
      document.documentElement.setAttribute("data-motion", "reduce");
      await Promise.resolve();
    });
    expect(el.getAttribute("data-qr-backend")).toBe("svg");
    expect(el.getAttribute("data-qr-mode")).toBe("flat");
    expect(cancelRaf).toHaveBeenCalled();
    expect(mockGl.deleteProgram).toHaveBeenCalledTimes(7);
    document.documentElement.removeAttribute("data-motion");
  });

  it("supports compact inline mode with showControls={false} while keeping canvas toggle active", async () => {
    const mockGl = createMockWebGl2();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((type: string) => {
      if (type === "webgl2") return mockGl.gl;
      return null;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MagicTreeQr
          text="https://work.weixin.qq.com/wework_admin/frame#apps"
          label="WeCom Console"
          size={136}
          showControls={false}
        />,
      );
    });
    await act(async () => {
      await flushGpuInit();
    });

    const el = host.querySelector("[data-ui-magic-tree-qr]")!;
    expect(el.getAttribute("data-qr-backend")).toBe("webgl2");
    expect(el.getAttribute("data-qr-mode")).toBe("tree");
    expect(el.querySelector("[data-ui-qr-toggle-view]")).toBeNull();
    expect(el.querySelector("[data-ui-qr-toggle-classic]")).toBeNull();

    const stage = el.querySelector<HTMLButtonElement>("button");
    expect(stage).not.toBeNull();
    await act(async () => {
      stage!.click();
    });
    expect(el.getAttribute("data-qr-mode")).toBe("flat");
  });
});
