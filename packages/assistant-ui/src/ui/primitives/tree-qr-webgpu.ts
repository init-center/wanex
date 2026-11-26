import type { TreeQrPalette, TreeQrScene } from "./tree-qr-scene.js";

export interface TreeQrRenderer {
  readonly backend: "webgpu" | "webgl2";
  render(
    timeSec: number,
    progress: number,
    burstTime?: number,
    cameraBobX?: number,
    cameraBobY?: number,
  ): void;
  resize(cssWidth: number, cssHeight: number, dpr: number): void;
  updateScene(scene: TreeQrScene, palette: TreeQrPalette): void;
  dispose(): void;
}

// Minimal local WebGPU type subset so @wanex/assistant-ui needs zero external @webgpu/types dependency.
interface GpuLikeBuffer {
  destroy(): void;
}
interface GpuLikeTextureView {}
interface GpuLikeTexture {
  createView(): GpuLikeTextureView;
  destroy(): void;
}
interface GpuLikeShaderModule {}
interface GpuLikeBindGroupLayout {}
interface GpuLikeBindGroup {}
interface GpuLikeRenderPipeline {}
interface GpuLikeRenderPassEncoder {
  setPipeline(pipeline: GpuLikeRenderPipeline): void;
  setBindGroup(index: number, group: GpuLikeBindGroup): void;
  draw(vertexCount: number, instanceCount?: number): void;
  end(): void;
}
interface GpuLikeCommandEncoder {
  beginRenderPass(descriptor: unknown): GpuLikeRenderPassEncoder;
  finish(): unknown;
}
interface GpuLikeDevice {
  queue: {
    writeBuffer(buffer: GpuLikeBuffer, offset: number, data: ArrayBufferView): void;
    submit(commands: readonly unknown[]): void;
  };
  createBuffer(descriptor: { size: number; usage: number }): GpuLikeBuffer;
  createTexture(descriptor: {
    size: { width: number; height: number };
    format: string;
    usage: number;
  }): GpuLikeTexture;
  createShaderModule(descriptor: { code: string }): GpuLikeShaderModule;
  createBindGroupLayout(descriptor: unknown): GpuLikeBindGroupLayout;
  createPipelineLayout(descriptor: { bindGroupLayouts: readonly GpuLikeBindGroupLayout[] }): unknown;
  createBindGroup(descriptor: unknown): GpuLikeBindGroup;
  createRenderPipeline(descriptor: unknown): GpuLikeRenderPipeline;
  createCommandEncoder(): GpuLikeCommandEncoder;
  pushErrorScope?(filter: "validation" | "out-of-memory" | "internal"): void;
  popErrorScope?(): Promise<unknown | null>;
  destroy?(): void;
}
interface GpuLikeAdapter {
  requestDevice(): Promise<GpuLikeDevice | null>;
}
interface GpuLikeCanvasContext {
  configure(config: { device: GpuLikeDevice; format: string; alphaMode: string }): void;
  getCurrentTexture(): GpuLikeTexture;
  unconfigure?(): void;
}
interface GpuLikeNavigator {
  gpu?: {
    requestAdapter(): Promise<GpuLikeAdapter | null>;
    getPreferredCanvasFormat(): string;
  };
}

const GPU_USAGE_COPY_DST = 0x0008;
const GPU_USAGE_UNIFORM = 0x0040;
const GPU_USAGE_STORAGE = 0x0080;
const GPU_TEX_RENDER_ATTACHMENT = 0x0010;
const GPU_STAGE_VERTEX = 0x1;
const GPU_STAGE_FRAGMENT = 0x2;

// 8 vec4f = 32 floats = 128 bytes uniform buffer
const UNIFORM_FLOAT_COUNT = 32;

const WGSL_COMMON = /* wgsl */ `
struct Uniforms {
  params: vec4f,          // x: aspect, y: time, z: progress, w: gridSize
  motion: vec4f,          // x: cameraBobX, y: cameraBobY, z: burstTime, w: seasonIndex
  env: vec4f,             // x: rainMode, y: trunkSeed, z: 0, w: 0
  customTint: vec4f,      // rgb + strength
  flatDarkCanopy: vec4f,  // rgb + 1
  flatDarkGrass: vec4f,   // rgb + 1
  flatLightStone: vec4f,  // rgb + 1
  pad: vec4f,
}

@group(0) @binding(0) var<uniform> u: Uniforms;

fn projectPos(p: vec3f) -> vec4f {
  let prog = u.params.z;
  let swayIdle = sin(u.params.y * 0.22) * 0.014 * (1.0 - prog);
  let isoY = mix(0.78539816, 0.0, prog) + u.motion.x + swayIdle;
  let isoX = mix(0.55, 1.57079633, prog) + u.motion.y;
  let cy = cos(isoY);
  let sy = sin(isoY);
  let cx = cos(isoX);
  let sx = sin(isoX);

  let ry_x = p.x * cy - p.z * sy;
  let ry_z = p.x * sy + p.z * cy;
  let rx_y = p.y * cx - ry_z * sx;
  let rx_z = p.y * sx + ry_z * cx;

  let viewScale = mix(1.26, 1.74, prog);
  let ar = max(u.params.x, 0.01);
  let scaleX = viewScale / max(ar, 1.0);
  let scaleY = viewScale / max(1.0 / ar, 1.0);
  let yOff = mix(-0.22, 0.0, prog);

  let depth = clamp(0.5 - rx_z * 0.25, 0.001, 0.999);
  return vec4f(ry_x * scaleX, (rx_y + yOff) * scaleY, depth, 1.0);
}

fn acesFilm(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

fn toSrgbSat(linearCol: vec3f, exposure: f32, sat: f32) -> vec3f {
  let mapped = acesFilm(linearCol * exposure);
  let gamma = pow(mapped, vec3f(1.0 / 2.2));
  let gray = dot(gamma, vec3f(0.299, 0.587, 0.114));
  return clamp(mix(vec3f(gray), gamma, sat), vec3f(0.0), vec3f(1.0));
}

fn unitCubePos(localIdx: u32) -> vec3f {
  var pos = array<vec3f, 36>(
    vec3f(-0.5, 0.5,-0.5), vec3f( 0.5, 0.5,-0.5), vec3f(-0.5, 0.5, 0.5),
    vec3f(-0.5, 0.5, 0.5), vec3f( 0.5, 0.5,-0.5), vec3f( 0.5, 0.5, 0.5),
    vec3f(-0.5,-0.5, 0.5), vec3f( 0.5,-0.5, 0.5), vec3f(-0.5,-0.5,-0.5),
    vec3f(-0.5,-0.5,-0.5), vec3f( 0.5,-0.5, 0.5), vec3f( 0.5,-0.5,-0.5),
    vec3f(-0.5,-0.5, 0.5), vec3f( 0.5,-0.5, 0.5), vec3f(-0.5, 0.5, 0.5),
    vec3f(-0.5, 0.5, 0.5), vec3f( 0.5,-0.5, 0.5), vec3f( 0.5, 0.5, 0.5),
    vec3f( 0.5,-0.5,-0.5), vec3f(-0.5,-0.5,-0.5), vec3f( 0.5, 0.5,-0.5),
    vec3f( 0.5, 0.5,-0.5), vec3f(-0.5,-0.5,-0.5), vec3f(-0.5, 0.5,-0.5),
    vec3f( 0.5,-0.5, 0.5), vec3f( 0.5,-0.5,-0.5), vec3f( 0.5, 0.5, 0.5),
    vec3f( 0.5, 0.5, 0.5), vec3f( 0.5,-0.5,-0.5), vec3f( 0.5, 0.5,-0.5),
    vec3f(-0.5,-0.5,-0.5), vec3f(-0.5,-0.5, 0.5), vec3f(-0.5, 0.5,-0.5),
    vec3f(-0.5, 0.5,-0.5), vec3f(-0.5,-0.5, 0.5), vec3f(-0.5, 0.5, 0.5)
  );
  return pos[localIdx];
}

fn unitCubeNormal(localIdx: u32) -> vec3f {
  let f = localIdx / 6u;
  if (f == 0u) { return vec3f(0.0, 1.0, 0.0); }
  if (f == 1u) { return vec3f(0.0,-1.0, 0.0); }
  if (f == 2u) { return vec3f(0.0, 0.0, 1.0); }
  if (f == 3u) { return vec3f(0.0, 0.0,-1.0); }
  if (f == 4u) { return vec3f(1.0, 0.0, 0.0); }
  return vec3f(-1.0, 0.0, 0.0);
}
`;

// 1. Courtyard stone & QR ground slab
const WGSL_BLOCKS = /* wgsl */ `
${WGSL_COMMON}
@group(0) @binding(1) var<storage, read> blocks: array<vec4f>;

struct BlockOut {
  @builtin(position) pos: vec4f,
  @location(0) normal: vec3f,
  @location(1) kind: f32,
  @location(2) seed: f32,
  @location(3) coord: vec2f,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> BlockOut {
  let b = blocks[ii];
  let gs = u.params.w;
  let cell = 1.0 / gs;
  let cx = (b.x + 0.5) * cell - 0.5;
  let cz = (b.y + 0.5) * cell - 0.5;
  let plinthH = mix(0.042, 0.008, u.params.z);
  let local = unitCubePos(vi);
  let wp = vec3f(cx + local.x * cell * 1.004, (local.y - 0.5) * plinthH, cz + local.z * cell * 1.004);

  var out: BlockOut;
  out.pos = projectPos(wp);
  out.normal = unitCubeNormal(vi);
  out.kind = b.z;
  out.seed = b.w;
  out.coord = vec2f(cx, cz);
  return out;
}

@fragment
fn fs(in: BlockOut) -> @location(0) vec4f {
  let prog = u.params.z;
  let season = u.motion.w;
  let N = normalize(in.normal);
  let sunDir = normalize(vec3f(-0.41, 0.86, -0.30));
  let ndl = max(dot(N, sunDir), 0.0);
  let kind = i32(in.kind + 0.5);
  let n1 = in.seed;
  let n2 = fract(sin(in.coord.x * 91.7 + in.coord.y * 57.3 + n1 * 37.1) * 43758.5);
  let n3 = fract(sin(in.coord.x * 41.3 - in.coord.y * 83.9 + n1 * 19.7) * 43758.5);

  // Offset soft tree shadow + trunk root AO on the courtyard
  let shVec = in.coord - vec2f(0.055, 0.055);
  let shDist = length(shVec);
  let shadowT = 1.0 - smoothstep(0.07, 0.45, shDist);
  let trunkAO = (1.0 - smoothstep(0.0, 0.12, length(in.coord))) * 0.18;
  let treeShadow = 1.0 - (shadowT * 0.28 + trunkAO) * (1.0 - prog);

  var stoneLight = vec3f(0.78, 0.74, 0.66);
  var stoneMid = vec3f(0.57, 0.53, 0.46);
  var stoneDark = vec3f(0.41, 0.38, 0.32);
  if (season > 0.5 && season < 1.5) {
    stoneLight = vec3f(0.75, 0.71, 0.62);
    stoneMid = vec3f(0.54, 0.50, 0.43);
    stoneDark = vec3f(0.39, 0.35, 0.29);
  } else if (season > 2.5) {
    stoneLight = vec3f(0.68, 0.73, 0.79);
    stoneMid = vec3f(0.50, 0.55, 0.62);
    stoneDark = vec3f(0.36, 0.41, 0.48);
  }

  var stone = stoneMid;
  if (n1 < 0.42) {
    stone = mix(stoneLight, stoneMid, n1 / 0.42);
  } else {
    stone = mix(stoneMid, stoneDark, (n1 - 0.42) / 0.58);
  }
  // Crisp courtyard flagstone mosaic contrast
  stone = stone * (0.88 + n2 * 0.24) * treeShadow;

  // Subtle seasonal ground speckles beneath the canopy
  let underCanopy = step(length(in.coord), 0.44);
  let speck = n3 * underCanopy;
  if (season < 0.5) {
    let customStr = u.customTint.w;
    let pTint = mix(vec3f(0.92, 0.72, 0.74), u.customTint.rgb * 0.85 + vec3f(0.15), customStr * 0.6);
    stone = mix(stone, pTint, step(0.84, speck) * 0.35);
  } else if (season < 1.5) {
    stone = mix(stone, vec3f(0.50, 0.66, 0.36), step(0.90, speck) * 0.22);
  } else if (season < 2.5) {
    let leafTint = mix(vec3f(0.86, 0.50, 0.14), vec3f(0.72, 0.32, 0.08), n1);
    stone = mix(stone, leafTint, step(0.74, speck) * 0.45);
  } else {
    stone = mix(stone, vec3f(0.94, 0.96, 0.99), step(0.68, speck) * 0.42);
  }

  var albedo = stone;
  if (N.y > 0.5) {
    if (kind == 2) {
      var gBase = mix(vec3f(0.14, 0.38, 0.08), vec3f(0.26, 0.52, 0.14), n1);
      if (season > 0.5 && season < 1.5) {
        gBase = mix(vec3f(0.06, 0.24, 0.02), vec3f(0.16, 0.40, 0.05), n1);
      } else if (season > 1.5 && season < 2.5) {
        gBase = mix(vec3f(0.46, 0.28, 0.08), vec3f(0.68, 0.42, 0.12), n1);
      } else if (season > 2.5) {
        gBase = mix(vec3f(0.46, 0.46, 0.42), vec3f(0.80, 0.85, 0.90), n1);
      }
      albedo = gBase;
    }
  } else {
    // Soft warm pale limestone slab bevel
    let sideBase = mix(vec3f(0.72, 0.69, 0.64), vec3f(0.84, 0.81, 0.76), n1);
    albedo = sideBase * (0.64 + ndl * 0.36);
  }

  let ambient = vec3f(0.32, 0.32, 0.34);
  let litLinear = albedo * (ambient + vec3f(1.18) * ndl * 0.84 + vec3f(0.10) * max(N.y, 0.0));
  var col3d = toSrgbSat(litLinear, 1.12, 1.18);

  // Autumn rain wet specular + dynamic concentric ripples on top faces
  let rainVis = u.env.x * (1.0 - prog);
  if (rainVis > 0.01 && N.y > 0.5) {
    let viewDir = normalize(vec3f(0.40, 0.62, 0.68));
    let halfVec = normalize(sunDir + viewDir);
    let spec = pow(max(dot(N, halfVec), 0.0), 28.0) * 0.14 * rainVis;
    col3d = col3d * mix(1.0, 0.90, rainVis) + vec3f(spec);

    let gPos = in.coord * u.params.w;
    let c1 = vec2f(sin(u.params.y * 0.8 + n1 * 6.0) * 5.0, cos(u.params.y * 0.7 + n2 * 5.0) * 5.0);
    let c2 = vec2f(cos(u.params.y * 0.6 + n2 * 8.0) * 6.0, sin(u.params.y * 0.9 + n1 * 7.0) * 6.0);
    let r1 = sin(length(gPos - c1) * 3.8 - u.params.y * 6.5) * 0.5 + 0.5;
    let r2 = sin(length(gPos - c2) * 3.2 - u.params.y * 5.4) * 0.5 + 0.5;
    let ripple = (smoothstep(0.55, 0.85, r1) + smoothstep(0.55, 0.85, r2)) * 0.022 * rainVis;
    col3d = clamp(col3d + vec3f(ripple * 0.82, ripple * 0.88, ripple), vec3f(0.0), vec3f(1.0));
  }

  // Smooth transition to mathematically high-contrast flat 2D QR modules
  var flatCol = u.flatLightStone.rgb;
  if (kind == 1) {
    flatCol = u.flatDarkCanopy.rgb * (0.86 + n1 * 0.14);
  } else if (kind == 2) {
    flatCol = u.flatDarkGrass.rgb * (0.86 + n1 * 0.14);
  }
  let flatBlend = smoothstep(0.28, 0.92, prog) * step(0.5, N.y);
  return vec4f(mix(col3d, flatCol, flatBlend), 1.0);
}
`;

// 2. Dense multi-tone wildflower & seasonal grass meadow
const WGSL_GRASS = /* wgsl */ `
${WGSL_COMMON}
@group(0) @binding(1) var<storage, read> grassData: array<vec4f>;

struct GrassOut {
  @builtin(position) pos: vec4f,
  @location(0) tipT: f32,
  @location(1) normalY: f32,
  @location(2) seed: f32,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> GrassOut {
  let g = grassData[ii];
  let prog = u.params.z;
  let vis = smoothstep(0.0, 0.35, 1.0 - prog);
  let bx = g.x;
  let bz = g.y;
  let seed = g.z;
  let bladeH = max(g.w, 0.026) * vis;

  let ang = seed * 6.2831853;
  let ca = cos(ang);
  let sa = sin(ang);
  let hw = 0.0052 * vis;

  let t = u.params.y;
  let tiltX = (seed - 0.5) * 0.42;
  let tiltZ = (fract(seed * 7.13) - 0.5) * 0.42;
  let windX = sin(t * 0.9 + bx * 8.0 + bz * 5.0) * 0.12 + sin(t * 2.1 + bx * 22.0) * 0.03;
  let windZ = sin(t * 0.7 + bz * 7.0 + bx * 4.0) * 0.08;
  let tipOffX = (tiltX + windX) * bladeH * 1.45;
  let tipOffZ = (tiltZ + windZ) * bladeH * 1.45;
  let droop = bladeH * seed * 0.14;

  var p = vec3f(bx, 0.0, bz);
  var tipT = 0.0;
  var ny = 0.35;
  if (vi == 0u) {
    p = vec3f(bx - hw * ca, 0.0, bz - hw * sa);
  } else if (vi == 1u) {
    p = vec3f(bx + hw * ca, 0.0, bz + hw * sa);
  } else {
    p = vec3f(bx + tipOffX, bladeH - droop, bz + tipOffZ);
    tipT = 1.0;
    ny = 0.92;
  }

  var out: GrassOut;
  out.pos = projectPos(p);
  out.tipT = tipT;
  out.normalY = ny;
  out.seed = seed;
  return out;
}

@fragment
fn fs(in: GrassOut) -> @location(0) vec4f {
  let season = u.motion.w;
  var darkGreen = vec3f(0.11, 0.32, 0.06);
  var midGreen = vec3f(0.22, 0.50, 0.11);
  var lightGreen = vec3f(0.36, 0.62, 0.18);
  var mossGreen = vec3f(0.28, 0.42, 0.14);
  var coralPink = vec3f(0.84, 0.38, 0.46);
  var dustyRose = vec3f(0.68, 0.34, 0.40);
  var yellowFlw = vec3f(0.82, 0.72, 0.20);
  var whiteFlw = vec3f(0.92, 0.90, 0.84);
  var lavender = vec3f(0.62, 0.46, 0.72);

  if (season < 0.5 && u.customTint.w > 0.01) {
    let cc = u.customTint.rgb;
    coralPink = mix(coralPink, cc * 0.95 + vec3f(0.08), u.customTint.w * 0.75);
    dustyRose = mix(dustyRose, cc * 0.70 + vec3f(0.06), u.customTint.w * 0.75);
  } else if (season > 0.5 && season < 1.5) {
    darkGreen = vec3f(0.04, 0.18, 0.02);
    midGreen = vec3f(0.09, 0.32, 0.03);
    lightGreen = vec3f(0.18, 0.44, 0.05);
    mossGreen = vec3f(0.11, 0.26, 0.03);
    coralPink = vec3f(0.14, 0.32, 0.04);
    dustyRose = vec3f(0.09, 0.24, 0.03);
    yellowFlw = vec3f(0.56, 0.58, 0.12);
    whiteFlw = vec3f(0.70, 0.74, 0.48);
    lavender = vec3f(0.20, 0.34, 0.09);
  } else if (season > 1.5 && season < 2.5) {
    darkGreen = vec3f(0.42, 0.24, 0.07);
    midGreen = vec3f(0.58, 0.34, 0.09);
    lightGreen = vec3f(0.76, 0.48, 0.12);
    mossGreen = vec3f(0.50, 0.30, 0.08);
    coralPink = vec3f(0.68, 0.28, 0.09);
    dustyRose = vec3f(0.58, 0.30, 0.10);
    yellowFlw = vec3f(0.84, 0.60, 0.14);
    whiteFlw = vec3f(0.78, 0.66, 0.42);
    lavender = vec3f(0.56, 0.34, 0.16);
  } else if (season > 2.5) {
    darkGreen = vec3f(0.34, 0.32, 0.26);
    midGreen = vec3f(0.48, 0.46, 0.38);
    lightGreen = vec3f(0.68, 0.66, 0.58);
    mossGreen = vec3f(0.40, 0.39, 0.32);
    coralPink = vec3f(0.64, 0.62, 0.58);
    dustyRose = vec3f(0.54, 0.52, 0.48);
    yellowFlw = vec3f(0.82, 0.20, 0.24);
    whiteFlw = vec3f(0.94, 0.96, 0.99);
    lavender = vec3f(0.60, 0.62, 0.66);
  }

  let tier = fract(in.seed * 7.31);
  var baseCol = darkGreen;
  var tipCol = midGreen;
  if (tier < 0.22) { baseCol = darkGreen; tipCol = midGreen; }
  else if (tier < 0.42) { baseCol = midGreen; tipCol = lightGreen; }
  else if (tier < 0.55) { baseCol = mossGreen; tipCol = lightGreen; }
  else if (tier < 0.68) { baseCol = dustyRose; tipCol = coralPink; }
  else if (tier < 0.77) { baseCol = midGreen; tipCol = coralPink; }
  else if (tier < 0.85) { baseCol = midGreen; tipCol = yellowFlw; }
  else if (tier < 0.93) { baseCol = mossGreen; tipCol = whiteFlw; }
  else { baseCol = dustyRose; tipCol = lavender; }

  var col = mix(baseCol, tipCol, in.tipT);
  if (season > 2.5) {
    col = mix(col, vec3f(0.92, 0.95, 0.99), in.tipT * 0.45);
  }

  let sunDir = normalize(vec3f(-0.41, 0.86, -0.30));
  let N = normalize(vec3f(0.0, in.normalY, 0.3));
  let ndl = max(dot(N, sunDir), 0.0);
  let lit = col * (vec3f(0.24, 0.26, 0.20) + vec3f(1.20) * ndl * 0.86);
  return vec4f(toSrgbSat(lit, 1.12, 1.52), 1.0);
}
`;

// 3. 8-sided tapered branches with procedural bark grooves, rings, and knots
const WGSL_BRANCHES = /* wgsl */ `
${WGSL_COMMON}
struct BranchSeg {
  a: vec4f,     // x0, y0, z0, r0
  b: vec4f,     // x1, y1, z1, r1
  info: vec4f,  // depth, seed, 0, 0
}
@group(0) @binding(1) var<storage, read> branches: array<BranchSeg>;

struct BranchOut {
  @builtin(position) pos: vec4f,
  @location(0) normal: vec3f,
  @location(1) depth: f32,
  @location(2) seed: f32,
  @location(3) ringT: f32,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> BranchOut {
  let seg = branches[ii];
  let prog = u.params.z;
  let vis = smoothstep(0.0, 0.42, 1.0 - prog);
  let p0 = seg.a.xyz;
  let p1 = seg.b.xyz;
  let r0 = seg.a.w * vis;
  let r1 = seg.b.w * vis;
  let depth = seg.info.x;

  let dir = normalize((p1 - p0) + vec3f(0.0, 0.0001, 0.0));
  let refUp = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(dir.y) > 0.95);
  let right = normalize(cross(dir, refUp));
  let fwd = normalize(cross(right, dir));

  // 8-sided prism = 8 quads = 48 verts
  let side = vi / 6u;
  let tri = vi % 6u;
  var corners = array<vec2f, 6>(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0),
    vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0)
  );
  let c = corners[tri];
  let angle = (f32(side) + c.x) * 0.78539816;
  let radial = right * cos(angle) + fwd * sin(angle);
  let center = mix(p0, p1, c.y);
  let rad = mix(r0, r1, c.y);

  let windAmp = min(depth / 4.0, 1.0) * 0.012 * vis;
  let windX = (sin(u.params.y * 0.65 + center.x * 12.0 + center.z * 8.0) + sin(u.params.y * 1.5 + center.y * 16.0) * 0.25) * windAmp;
  let windZ = sin(u.params.y * 0.5 + center.z * 10.0) * windAmp * 0.65;
  let wp = (center + radial * rad + vec3f(windX, 0.0, windZ)) * vec3f(1.0, vis, 1.0);

  var out: BranchOut;
  out.pos = projectPos(wp);
  out.normal = radial;
  out.depth = depth;
  out.seed = seg.info.y;
  out.ringT = c.y;
  return out;
}

@fragment
fn fs(in: BranchOut) -> @location(0) vec4f {
  let N = normalize(in.normal);
  let depthT = min(in.depth / 5.0, 1.0);
  let seed = in.seed;
  let t = in.ringT;
  let ts = u.env.y;

  let barkDark = vec3f(0.28, 0.15, 0.08);
  let barkBase = vec3f(0.45, 0.26, 0.14);
  let barkLight = vec3f(0.60, 0.38, 0.22);
  var bark = mix(barkBase, barkLight, depthT * 0.55);

  let n1 = fract(sin(seed * 43.7 + in.depth * 17.3) * 43758.5);
  let n2 = fract(sin(seed * 73.1 + in.depth * 31.1 + 127.1) * 43758.5);
  let gAng = atan2(N.z, N.x);
  let groove = (sin(gAng * (8.0 + ts * 6.0) + n1 * 3.0) * 0.5 + 0.5) * 0.22 + 0.78;
  let ring = sin(t * (18.0 + ts * 8.0) + n2 * 6.0) * 0.11 + 0.89;
  let knot = smoothstep(0.87, 0.96, sin(seed * 47.3 + t * 13.0 + gAng * 3.0)) * 0.12;
  bark = max(mix(barkDark, bark, 0.74 + n1 * 0.26) * groove * ring - vec3f(knot), vec3f(0.06));

  let sunDir = normalize(vec3f(-0.41, 0.86, -0.30));
  let ndl = max(dot(N, sunDir) * 0.68 + 0.32, 0.0);
  let back = max(dot(-N, sunDir), 0.0) * depthT * 0.08 * vec3f(0.65, 0.36, 0.22);
  let ao = 0.78 + depthT * 0.22;
  let lit = bark * (vec3f(0.36, 0.34, 0.35) + vec3f(1.15) * ndl * 0.78) * ao + back;
  return vec4f(toSrgbSat(lit, 1.06, 1.24), 1.0);
}
`;

// Shared 108-vertex curved 3D 5-petal blossom / 3-petal leaf generator + sRGB SSS shading
const WGSL_FLOWER_HELPERS = /* wgsl */ `
struct FlowerEval {
  offset: vec3f,
  normal: vec3f,
  petalT: f32,
  isCenter: f32,
}

fn evalFlowerMesh(
  vi: u32,
  petalLength: f32,
  petalWidth: f32,
  curlHeight: f32,
  centerRadius: f32,
  baseRot: f32,
  isLeaf: f32
) -> FlowerEval {
  var res: FlowerEval;
  res.offset = vec3f(0.0);
  res.normal = vec3f(0.0, 1.0, 0.0);
  res.petalT = 0.0;
  res.isCenter = 0.0;

  if (vi < 90u) {
    let petalIdx = vi / 18u;
    let segVert = vi % 18u;
    let segIdx = segVert / 6u;
    let triVert = segVert % 6u;

    let pAng = f32(petalIdx) * 1.256637 + baseRot;
    let ca = cos(pAng);
    let sa = sin(pAng);
    let pScale = select(1.0, 0.0, isLeaf > 0.5 && petalIdx >= 3u);

    var rowIdx = segIdx;
    var side = -1.0;
    if (triVert == 1u) { rowIdx = segIdx; side = 1.0; }
    else if (triVert == 2u) { rowIdx = segIdx + 1u; side = -1.0; }
    else if (triVert == 3u) { rowIdx = segIdx + 1u; side = -1.0; }
    else if (triVert == 4u) { rowIdx = segIdx; side = 1.0; }
    else if (triVert == 5u) { rowIdx = segIdx + 1u; side = 1.0; }

    let t = f32(rowIdx) / 3.0;
    res.petalT = t;
    let dist = t * petalLength * pScale;
    let hw = petalWidth * sin(t * 3.14159265) * sqrt(max(0.0, 1.0 - t * 0.32)) * pScale;
    let curl = curlHeight * 4.0 * t * (1.0 - t);

    res.offset = vec3f(dist * ca + side * hw * (-sa), curl, dist * sa + side * hw * ca);
    let slope = curlHeight * 4.0 * (1.0 - 2.0 * t);
    res.normal = normalize(vec3f(-slope * ca + side * 0.22 * sa, 1.0, -slope * sa - side * 0.22 * ca));
  } else {
    res.isCenter = 1.0;
    let dVert = vi - 90u;
    let triIdx = dVert / 3u;
    let tv = dVert % 3u;
    let elev = curlHeight * 0.82;
    if (tv == 0u) {
      res.offset = vec3f(0.0, elev, 0.0);
    } else {
      let aIdx = select(triIdx, triIdx + 1u, tv == 2u);
      let ang = f32(aIdx) * 1.04719755 + baseRot;
      res.offset = vec3f(cos(ang) * centerRadius, elev * 0.88, sin(ang) * centerRadius);
    }
  }
  return res;
}

fn rotateRodrigues(v: vec3f, axX: f32, axZ: f32, c: f32, s: f32) -> vec3f {
  let dotAO = axX * v.x + axZ * v.z;
  let cx = -axZ * v.y;
  let cy = axZ * v.x - axX * v.z;
  let cz = axX * v.y;
  return vec3f(
    v.x * c + cx * s + axX * dotAO * (1.0 - c),
    v.y * c + cy * s,
    v.z * c + cz * s + axZ * dotAO * (1.0 - c)
  );
}

fn shadeBlossom(
  N: vec3f,
  t: f32,
  seed: f32,
  isLeaf: f32,
  isCenter: f32,
  season: f32
) -> vec3f {
  var leafDark = vec3f(0.22, 0.40, 0.20);
  var leafMid = vec3f(0.38, 0.56, 0.28);
  var leafLight = vec3f(0.54, 0.70, 0.36);
  var leafOlive = vec3f(0.46, 0.52, 0.26);

  if (season > 0.5 && season < 1.5) {
    leafDark = vec3f(0.05, 0.20, 0.02);
    leafMid = vec3f(0.11, 0.34, 0.04);
    leafLight = vec3f(0.22, 0.50, 0.07);
    leafOlive = vec3f(0.15, 0.38, 0.05);
  } else if (season > 1.5 && season < 2.5) {
    leafDark = vec3f(0.48, 0.13, 0.04);
    leafMid = vec3f(0.68, 0.26, 0.06);
    leafLight = vec3f(0.84, 0.46, 0.10);
    leafOlive = vec3f(0.76, 0.50, 0.08);
  } else if (season > 2.5) {
    leafDark = vec3f(0.03, 0.14, 0.10);
    leafMid = vec3f(0.07, 0.24, 0.18);
    leafLight = vec3f(0.14, 0.36, 0.27);
    leafOlive = vec3f(0.09, 0.27, 0.20);
  }

  let shadeDeep = vec3f(0.85, 0.24, 0.40);
  let shadeMed = vec3f(0.92, 0.42, 0.54);
  let shadeLight = vec3f(0.96, 0.60, 0.68);
  let shadePale = vec3f(0.98, 0.76, 0.82);
  let shadeBlush = vec3f(0.97, 0.66, 0.74);
  let shadeWhite = vec3f(0.99, 0.89, 0.92);
  let stamenGold = vec3f(0.94, 0.80, 0.34);

  var baseCol = vec3f(0.0);
  if (isLeaf > 0.5) {
    let lt = fract(seed * 5.17);
    var l0 = leafDark;
    var l1 = leafMid;
    if (lt < 0.35) { l0 = leafDark; l1 = leafMid; }
    else if (lt < 0.62) { l0 = leafMid; l1 = leafLight; }
    else if (lt < 0.85) { l0 = leafOlive; l1 = leafLight; }
    else { l0 = leafDark; l1 = leafOlive; }
    baseCol = mix(l0, l1, t);

    if (season > 2.5) {
      let clusterSnow = smoothstep(0.56, 0.86, fract(seed * 7.13));
      let snowCap = smoothstep(0.32, 0.84, N.y) * clusterSnow;
      baseCol = mix(baseCol, vec3f(0.90, 0.94, 0.99), snowCap * 0.78);
      baseCol = mix(baseCol, vec3f(0.78, 0.88, 0.97), t * clusterSnow * 0.24);
      // Winter crimson plum / holly blossom accents
      if (fract(seed * 19.7) > 0.86) {
        baseCol = mix(vec3f(0.72, 0.05, 0.12), vec3f(0.95, 0.18, 0.28), t);
      }
    }
  } else if (isCenter > 0.5) {
    let gold = stamenGold * (0.9 + fract(seed * 13.3) * 0.16);
    baseCol = mix(gold, mix(leafDark, leafMid, fract(seed * 5.17)), min(season, 1.0));
  } else {
    let tier = fract(seed * 7.31);
    var p0 = shadeDeep;
    var p1 = shadeMed;
    if (tier < 0.20) { p0 = shadeDeep; p1 = shadeMed; }
    else if (tier < 0.36) { p0 = shadeMed; p1 = shadeLight; }
    else if (tier < 0.52) { p0 = shadeLight; p1 = shadePale; }
    else if (tier < 0.68) { p0 = shadeBlush; p1 = shadePale; }
    else if (tier < 0.84) { p0 = shadePale; p1 = shadeWhite; }
    else { p0 = shadeDeep; p1 = shadeBlush; }
    baseCol = mix(p0, p1, t);
    let vein = 1.0 - (1.0 - abs(t - 0.5) * 2.0) * 0.08;
    baseCol = baseCol * vein;
  }

  let customStr = u.customTint.w;
  if (season < 0.5 && customStr > 0.01 && isLeaf < 0.5 && isCenter < 0.5) {
    let ccLin = pow(max(u.customTint.rgb, vec3f(0.001)), vec3f(2.0));
    let luma = dot(baseCol, vec3f(0.299, 0.587, 0.114));
    let delta = luma - 0.68;
    let tinted = clamp(ccLin * (0.68 + delta * 1.35) + vec3f(max(delta, 0.0) * 0.14), vec3f(0.01), vec3f(1.0));
    baseCol = mix(baseCol, tinted, customStr);
  }

  let sunDir = normalize(vec3f(-0.41, 0.86, -0.30));
  let ndl = max(dot(N, sunDir), 0.0);
  let sssBack = max(dot(-N, sunDir), 0.0);
  var sssCol = mix(vec3f(1.0, 0.62, 0.72), vec3f(0.55, 0.84, 0.36), isLeaf);
  if (season < 0.5 && customStr > 0.01 && isLeaf < 0.5) {
    sssCol = mix(sssCol, u.customTint.rgb * 0.9 + vec3f(0.15), customStr);
  } else if (season > 1.5 && season < 2.5) {
    sssCol = vec3f(1.0, 0.58, 0.22);
  } else if (season > 2.5) {
    sssCol = vec3f(0.84, 0.92, 1.0);
  }
  let subsurface = sssBack * 0.24 * sssCol;
  let skyContrib = max(N.y, 0.0) * 0.14 * vec3f(0.92, 0.90, 0.94);
  let underside = mix(0.62, 1.0, max(N.y, 0.0)) * mix(0.91, 1.0, fract(seed * 11.3));
  let viewDir = normalize(vec3f(0.40, 0.60, 0.70));
  let rim = pow(1.0 - max(dot(N, viewDir), 0.0), 3.0) * 0.10 * vec3f(1.0, 0.92, 0.94);

  let lit = baseCol * underside * (vec3f(0.30, 0.30, 0.32) + vec3f(1.22) * ndl * 0.88) + subsurface + skyContrib + rim;
  let sat = select(1.65, 1.48, season > 2.5);
  return toSrgbSat(lit, 1.06, sat);
}
`;

// 4. Canopy 3D curved blossoms, leaves & fallen courtyard petals
const WGSL_FLOWERS = /* wgsl */ `
${WGSL_COMMON}
${WGSL_FLOWER_HELPERS}
@group(0) @binding(1) var<storage, read> flowers: array<vec4f>;

struct FlowerOut {
  @builtin(position) pos: vec4f,
  @location(0) normal: vec3f,
  @location(1) petalT: f32,
  @location(2) packedSeed: f32,
  @location(3) isCenter: f32,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> FlowerOut {
  let fd = flowers[ii];
  let prog = u.params.z;
  let season = u.motion.w;
  let vis = smoothstep(0.0, 0.58, 1.0 - prog);

  var out: FlowerOut;
  out.normal = vec3f(0.0, 1.0, 0.0);
  out.petalT = 0.0;
  out.packedSeed = fd.w;
  out.isCenter = 0.0;

  if (vis < 0.01) {
    out.pos = vec4f(0.0, 0.0, -10.0, 1.0);
    return out;
  }

  let origIsLeaf = step(1.0, fd.w);
  let seed = fd.w - origIsLeaf;
  let isLeaf = select(origIsLeaf, 1.0, season > 0.5);
  let isGround = step(fd.y, 0.025);

  // Sparse airy autumn branches (~32% culled) & cleaner summer ground
  if (season > 1.5 && season < 2.5 && isGround < 0.5 && fract(seed * 4.37) < 0.32) {
    out.pos = vec4f(0.0, 0.0, -10.0, 1.0);
    return out;
  }
  if (season > 0.5 && season < 1.5 && isGround > 0.5 && fract(seed * 7.13) < 0.72) {
    out.pos = vec4f(0.0, 0.0, -10.0, 1.0);
    return out;
  }

  let t = u.params.y;
  let windFactor = (1.0 - isGround) * vis;
  let swayX = (sin(t * 0.55 + fd.x * 7.0 + fd.z * 5.0) * 0.016 + sin(t * 1.3 + fd.x * 18.0) * 0.005) * windFactor;
  let swayZ = sin(t * 0.45 + fd.z * 7.0 + fd.x * 4.0) * 0.011 * windFactor;

  let baseScale = (0.029 + seed * 0.015) * vis * select(1.0, 0.78, isGround > 0.5);
  let petalLen = mix(baseScale * 0.90, baseScale * 1.32, isLeaf);
  let petalWid = mix(baseScale * 0.44, baseScale * 0.24, isLeaf);
  let curlH = mix(0.0075, 0.0040, isLeaf) * vis;
  let centerR = mix(0.0052, 0.0020, isLeaf) * vis;
  let baseRot = seed * 6.2831853;

  let mesh = evalFlowerMesh(vi, petalLen, petalWid, curlH, centerR, baseRot, isLeaf);
  let tiltAngle = select((seed * 0.36 + 0.08) * (1.0 - isLeaf * 0.35), 0.04, isGround > 0.5);
  let tiltDir = seed * 19.91;
  let tc = cos(tiltAngle);
  let ts = sin(tiltAngle);
  let axX = cos(tiltDir);
  let axZ = sin(tiltDir);

  let rotOff = rotateRodrigues(mesh.offset, axX, axZ, tc, ts) * vis;
  let rotN = normalize(rotateRodrigues(mesh.normal, axX, axZ, tc, ts));
  let wp = vec3f(fd.x + swayX, fd.y * mix(1.0, 0.15, prog), fd.z + swayZ) + rotOff;

  out.pos = projectPos(wp);
  out.normal = rotN;
  out.petalT = mesh.petalT;
  out.isCenter = mesh.isCenter;
  return out;
}

@fragment
fn fs(in: FlowerOut) -> @location(0) vec4f {
  let season = u.motion.w;
  let origIsLeaf = step(1.0, in.packedSeed);
  let seed = in.packedSeed - origIsLeaf;
  let isLeaf = select(origIsLeaf, 1.0, season > 0.5);
  let col = shadeBlossom(normalize(in.normal), in.petalT, seed, isLeaf, in.isCenter, season);
  return vec4f(col, 1.0);
}
`;

// 5. Drifting aerial falling petals / maple leaves / winter snowflakes + transition burst
const WGSL_FALLING_PETALS = /* wgsl */ `
${WGSL_COMMON}
${WGSL_FLOWER_HELPERS}
@group(0) @binding(1) var<storage, read> petals: array<vec4f>;

struct PetalOut {
  @builtin(position) pos: vec4f,
  @location(0) normal: vec3f,
  @location(1) petalT: f32,
  @location(2) seed: f32,
  @location(3) isCenter: f32,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> PetalOut {
  let pd = petals[ii];
  let prog = u.params.z;
  let season = u.motion.w;
  let seed = pd.w;
  let vis = smoothstep(0.0, 0.42, 1.0 - prog);

  var out: PetalOut;
  out.normal = vec3f(0.0, 1.0, 0.0);
  out.petalT = 0.0;
  out.seed = seed;
  out.isCenter = 0.0;

  // Hide falling petals in summer (butterflies own the summer air)
  if (vis < 0.01 || (season > 0.5 && season < 1.5)) {
    out.pos = vec4f(0.0, 0.0, -10.0, 1.0);
    return out;
  }

  let t = u.params.y;
  let cyclePeriod = 7.5 + seed * 5.5;
  let cycleT = fract((t + seed * 83.0) / cyclePeriod);
  let fade = smoothstep(0.0, 0.06, cycleT) * (1.0 - smoothstep(0.92, 1.0, cycleT)) * vis;
  if (fade < 0.01) {
    out.pos = vec4f(0.0, 0.0, -10.0, 1.0);
    return out;
  }

  let fallY = mix(pd.y, 0.012, cycleT);
  let driftX = sin(t * 0.55 + seed * 6.0) * 0.065 * cycleT + sin(t * 1.3 + seed * 14.0) * 0.018 * cycleT;
  let driftZ = sin(t * 0.42 + seed * 9.0) * 0.045 * cycleT + cos(t * 0.9 + seed * 4.0) * 0.014 * cycleT;

  // Radial blossom burst when user toggles 3D <-> 2D
  let burstAge = t - u.motion.z;
  let burstInt = smoothstep(2.2, 0.0, burstAge) * step(0.0, u.motion.z);
  let bAng = seed * 18.85 + f32(ii) * 3.88;
  let bRad = burstInt * 0.22 * (0.45 + seed * 0.55);
  let center = vec3f(
    pd.x + driftX + cos(bAng) * bRad,
    fallY + burstInt * burstInt * 0.10 * (0.4 + seed * 0.6),
    pd.z + driftZ + sin(bAng) * bRad
  );

  let isLeaf = select(0.0, 1.0, season > 1.5 && season < 2.5);
  let fScale = (0.020 + seed * 0.012) * fade;
  let pLen = mix(fScale * 0.88, fScale * 1.25, isLeaf);
  let pWid = mix(fScale * 0.42, fScale * 0.25, isLeaf);
  let curlH = 0.0055 * fade;
  let cRad = 0.0038 * fade;
  let rot = seed * 6.283 + t * (0.9 + seed * 1.3);

  let mesh = evalFlowerMesh(vi, pLen, pWid, curlH, cRad, rot, isLeaf);
  let tiltAngle = 0.35 + cycleT * 1.4 + sin(t * 1.1 + seed * 7.0) * 0.45;
  let tiltDir = t * (0.6 + seed * 0.9) + seed * 6.283;
  let tc = cos(tiltAngle);
  let ts = sin(tiltAngle);
  let axX = cos(tiltDir);
  let axZ = sin(tiltDir);

  out.pos = projectPos(center + rotateRodrigues(mesh.offset, axX, axZ, tc, ts));
  out.normal = normalize(rotateRodrigues(mesh.normal, axX, axZ, tc, ts));
  out.petalT = mesh.petalT;
  out.isCenter = mesh.isCenter;
  return out;
}

@fragment
fn fs(in: PetalOut) -> @location(0) vec4f {
  let season = u.motion.w;
  if (season > 2.5) {
    // Crisp gleaming winter snowflake
    let snow = mix(vec3f(0.86, 0.92, 0.99), vec3f(1.0, 1.0, 1.0), in.petalT);
    return vec4f(snow, 1.0);
  }
  let isLeaf = select(0.0, 1.0, season > 1.5 && season < 2.5);
  let col = shadeBlossom(normalize(in.normal), in.petalT, in.seed, isLeaf, in.isCenter, season);
  return vec4f(col, 1.0);
}
`;

// 6. Autumn slanted rain streaks (translucent, depthWrite disabled)
const WGSL_RAIN = /* wgsl */ `
${WGSL_COMMON}
@group(0) @binding(1) var<storage, read> rainData: array<vec4f>;

struct RainOut {
  @builtin(position) pos: vec4f,
  @location(0) alpha: f32,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> RainOut {
  let rd = rainData[ii];
  let prog = u.params.z;
  let vis = smoothstep(0.0, 0.32, 1.0 - prog) * u.env.x;
  var out: RainOut;
  out.alpha = 0.0;
  if (vis < 0.01) {
    out.pos = vec4f(0.0, 0.0, -10.0, 1.0);
    return out;
  }

  let seed = rd.w;
  let speed = 1.6 + seed * 1.1;
  let cycleT = fract((u.params.y * speed + rd.z * 10.0) * 0.36);
  let dropY = mix(1.05, 0.02, cycleT);
  let bx = rd.x + 0.028 * cycleT;
  let bz = rd.y + 0.014 * cycleT;
  let sLen = 0.082 + seed * 0.052;
  let sWid = 0.0028;

  var qv = array<vec2f, 6>(
    vec2f(-1.0, 0.0), vec2f(1.0, 0.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0)
  );
  let q = qv[vi];
  let fade = smoothstep(0.0, 0.12, cycleT) * (1.0 - smoothstep(0.84, 1.0, cycleT));
  out.alpha = fade * vis * (0.20 + seed * 0.14);
  out.pos = projectPos(vec3f(bx + q.x * sWid - q.y * 0.006, dropY + q.y * sLen, bz));
  return out;
}

@fragment
fn fs(in: RainOut) -> @location(0) vec4f {
  if (in.alpha < 0.01) { discard; }
  let col = vec3f(0.62, 0.68, 0.78);
  return vec4f(col * in.alpha, in.alpha);
}
`;

// 7. Summer orbiting fluttering 4-color 3D butterflies
const WGSL_BUTTERFLIES = /* wgsl */ `
${WGSL_COMMON}
@group(0) @binding(1) var<storage, read> butterflyData: array<vec4f>;

struct ButterflyOut {
  @builtin(position) pos: vec4f,
  @location(0) wingT: f32,
  @location(1) seed: f32,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> ButterflyOut {
  let bd = butterflyData[ii];
  let prog = u.params.z;
  let season = u.motion.w;
  let summerVis = 1.0 - abs(season - 1.0);
  let vis = smoothstep(0.0, 0.40, 1.0 - prog) * smoothstep(0.0, 0.5, summerVis);

  var out: ButterflyOut;
  out.wingT = 0.0;
  out.seed = bd.w;
  if (vis < 0.01) {
    out.pos = vec4f(0.0, 0.0, -10.0, 1.0);
    return out;
  }

  let t = u.params.y;
  let seed = bd.w;
  let orbitAngle = t * bd.y + seed * 6.2831853;
  let wobble = sin(t * 2.4 + seed * 8.0) * 0.32;
  let bobY = sin(t * 1.9 + seed * 5.0) * 0.055;
  let cx = cos(orbitAngle + wobble) * bd.x;
  let cz = sin(orbitAngle + wobble) * bd.x;
  let cy = bd.z + bobY;

  let dirX = -sin(orbitAngle + wobble);
  let dirZ = cos(orbitAngle + wobble);
  let perpX = dirZ;
  let perpZ = -dirX;

  let flapAngle = abs(sin(t * (10.0 + seed * 7.0) + seed * 10.0)) * 0.72 + 0.14;
  let span = (0.040 + seed * 0.016) * vis;
  let wLen = (0.036 + seed * 0.012) * vis;
  let isRight = vi >= 3u;
  let wv = vi % 3u;
  let sign = select(-1.0, 1.0, isRight);

  var wp = vec3f(cx, cy, cz);
  if (wv == 1u) {
    let up = sin(flapAngle) * span * 0.74;
    let outW = cos(flapAngle) * span;
    wp = vec3f(cx + perpX * outW * sign + dirX * wLen * 0.62, cy + up, cz + perpZ * outW * sign + dirZ * wLen * 0.62);
    out.wingT = 1.0;
  } else if (wv == 2u) {
    let up = sin(flapAngle) * span * 0.42;
    let outW = cos(flapAngle) * span * 0.88;
    wp = vec3f(cx + perpX * outW * sign - dirX * wLen * 0.62, cy + up, cz + perpZ * outW * sign - dirZ * wLen * 0.62);
    out.wingT = 0.7;
  }

  out.pos = projectPos(wp);
  return out;
}

@fragment
fn fs(in: ButterflyOut) -> @location(0) vec4f {
  let tier = fract(in.seed * 3.17);
  var w0 = vec3f(0.06, 0.24, 0.88);
  var w1 = vec3f(0.22, 0.56, 1.0);
  if (tier >= 0.25 && tier < 0.50) {
    w0 = vec3f(0.90, 0.28, 0.02);
    w1 = vec3f(1.0, 0.58, 0.08);
  } else if (tier >= 0.50 && tier < 0.75) {
    w0 = vec3f(0.88, 0.64, 0.02);
    w1 = vec3f(1.0, 0.88, 0.16);
  } else if (tier >= 0.75) {
    w0 = vec3f(0.78, 0.08, 0.42);
    w1 = vec3f(0.98, 0.34, 0.62);
  }
  var col = mix(w0, w1, in.wingT) * mix(0.45, 1.0, smoothstep(0.0, 0.28, in.wingT));
  if (fract(in.seed * 7.3 + in.wingT * 3.1) > 0.80 && in.wingT > 0.4) {
    col = col * 0.25;
  }
  return vec4f(toSrgbSat(col * 0.92, 1.05, 1.75), 1.0);
}
`;

export async function createWebGpuTreeQrRenderer(
  canvas: HTMLCanvasElement,
  initialScene: TreeQrScene,
  initialPalette: TreeQrPalette,
): Promise<TreeQrRenderer | null> {
  const gpuNav = (typeof navigator !== "undefined" ? navigator : undefined) as
    | GpuLikeNavigator
    | undefined;
  if (!gpuNav?.gpu) return null;

  let adapter: GpuLikeAdapter | null = null;
  let device: GpuLikeDevice | null = null;
  let ctx: GpuLikeCanvasContext | null = null;
  try {
    adapter = await gpuNav.gpu.requestAdapter();
    if (!adapter) return null;
    device = await adapter.requestDevice();
    if (!device) return null;
    ctx = canvas.getContext("webgpu") as unknown as GpuLikeCanvasContext | null;
    if (!ctx) return null;
  } catch {
    return null;
  }

  const format = gpuNav.gpu.getPreferredCanvasFormat();
  let width = Math.max(1, canvas.width || 480);
  let height = Math.max(1, canvas.height || 480);
  ctx.configure({ device, format, alphaMode: "premultiplied" });

  const uniformData = new Float32Array(UNIFORM_FLOAT_COUNT);
  const uniformBuffer = device.createBuffer({
    size: uniformData.byteLength,
    usage: GPU_USAGE_UNIFORM | GPU_USAGE_COPY_DST,
  });

  const bindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPU_STAGE_VERTEX | GPU_STAGE_FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPU_STAGE_VERTEX, buffer: { type: "read-only-storage" } },
    ],
  });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] });

  const makePipeline = (code: string, depthWrite = true, premulAlphaBlend = false) => {
    const mod = device!.createShaderModule({ code });
    return device!.createRenderPipeline({
      layout: pipelineLayout,
      vertex: { module: mod, entryPoint: "vs" },
      fragment: {
        module: mod,
        entryPoint: "fs",
        targets: [
          {
            format,
            blend: premulAlphaBlend
              ? {
                  color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
                  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
                }
              : {
                  color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
                  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
                },
          },
        ],
      },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: {
        depthWriteEnabled: depthWrite,
        depthCompare: "less",
        format: "depth24plus",
      },
    });
  };

  device.pushErrorScope?.("validation");
  const blockPipeline = makePipeline(WGSL_BLOCKS, true, false);
  const grassPipeline = makePipeline(WGSL_GRASS, true, false);
  const branchPipeline = makePipeline(WGSL_BRANCHES, true, false);
  const flowerPipeline = makePipeline(WGSL_FLOWERS, true, false);
  const fallingPipeline = makePipeline(WGSL_FALLING_PETALS, true, false);
  const butterflyPipeline = makePipeline(WGSL_BUTTERFLIES, true, false);
  const rainPipeline = makePipeline(WGSL_RAIN, false, true);
  if (device.popErrorScope) {
    const validationError = await device.popErrorScope();
    if (validationError) {
      uniformBuffer.destroy();
      ctx.unconfigure?.();
      device.destroy?.();
      return null;
    }
  }

  let depthTexture = device.createTexture({
    size: { width, height },
    format: "depth24plus",
    usage: GPU_TEX_RENDER_ATTACHMENT,
  });

  let blockBuf: GpuLikeBuffer | null = null;
  let grassBuf: GpuLikeBuffer | null = null;
  let branchBuf: GpuLikeBuffer | null = null;
  let flowerBuf: GpuLikeBuffer | null = null;
  let fallingBuf: GpuLikeBuffer | null = null;
  let rainBuf: GpuLikeBuffer | null = null;
  let butterflyBuf: GpuLikeBuffer | null = null;

  let blockGroup: GpuLikeBindGroup | null = null;
  let grassGroup: GpuLikeBindGroup | null = null;
  let branchGroup: GpuLikeBindGroup | null = null;
  let flowerGroup: GpuLikeBindGroup | null = null;
  let fallingGroup: GpuLikeBindGroup | null = null;
  let rainGroup: GpuLikeBindGroup | null = null;
  let butterflyGroup: GpuLikeBindGroup | null = null;

  let scene = initialScene;
  let palette = initialPalette;
  let disposed = false;

  const makeStorage = (arr: Float32Array): { buf: GpuLikeBuffer; group: GpuLikeBindGroup } => {
    const safeBytes = Math.max(48, Math.ceil(arr.byteLength / 16) * 16);
    const buf = device!.createBuffer({
      size: safeBytes,
      usage: GPU_USAGE_STORAGE | GPU_USAGE_COPY_DST,
    });
    if (arr.byteLength > 0) {
      device!.queue.writeBuffer(buf, 0, arr);
    }
    const group = device!.createBindGroup({
      layout: bindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: uniformBuffer } },
        { binding: 1, resource: { buffer: buf } },
      ],
    });
    return { buf, group };
  };

  const uploadScene = (nextScene: TreeQrScene, nextPalette: TreeQrPalette) => {
    scene = nextScene;
    palette = nextPalette;
    blockBuf?.destroy();
    grassBuf?.destroy();
    branchBuf?.destroy();
    flowerBuf?.destroy();
    fallingBuf?.destroy();
    rainBuf?.destroy();
    butterflyBuf?.destroy();

    const b = makeStorage(scene.blocks);
    blockBuf = b.buf;
    blockGroup = b.group;

    const g = makeStorage(scene.grass);
    grassBuf = g.buf;
    grassGroup = g.group;

    const br = makeStorage(scene.branches);
    branchBuf = br.buf;
    branchGroup = br.group;

    const fl = makeStorage(scene.flowers);
    flowerBuf = fl.buf;
    flowerGroup = fl.group;

    const fp = makeStorage(scene.fallingPetals);
    fallingBuf = fp.buf;
    fallingGroup = fp.group;

    const rn = makeStorage(scene.rain);
    rainBuf = rn.buf;
    rainGroup = rn.group;

    const bf = makeStorage(scene.butterflies);
    butterflyBuf = bf.buf;
    butterflyGroup = bf.group;

    writePaletteUniforms(uniformData, palette, scene.trunkSeed);
  };

  uploadScene(initialScene, initialPalette);

  return {
    backend: "webgpu",
    resize(cssWidth: number, cssHeight: number, dpr: number) {
      if (disposed) return;
      const nextW = Math.max(1, Math.floor(cssWidth * dpr));
      const nextH = Math.max(1, Math.floor(cssHeight * dpr));
      if (nextW === width && nextH === height) return;
      width = nextW;
      height = nextH;
      canvas.width = width;
      canvas.height = height;
      depthTexture.destroy();
      depthTexture = device!.createTexture({
        size: { width, height },
        format: "depth24plus",
        usage: GPU_TEX_RENDER_ATTACHMENT,
      });
    },
    updateScene(nextScene: TreeQrScene, nextPalette: TreeQrPalette) {
      if (disposed) return;
      uploadScene(nextScene, nextPalette);
    },
    render(
      timeSec: number,
      progress: number,
      burstTime = -10,
      cameraBobX = 0,
      cameraBobY = 0,
    ) {
      if (disposed || !blockGroup) return;
      uniformData[0] = width / Math.max(1, height);
      uniformData[1] = timeSec;
      uniformData[2] = progress;
      uniformData[3] = scene.gridSize;
      uniformData[4] = cameraBobX;
      uniformData[5] = cameraBobY;
      uniformData[6] = burstTime;
      uniformData[7] = palette.seasonIndex;
      device!.queue.writeBuffer(uniformBuffer, 0, uniformData);

      const colorView = ctx!.getCurrentTexture().createView();
      const depthView = depthTexture.createView();
      const encoder = device!.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: colorView,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: "clear",
            storeOp: "store",
          },
        ],
        depthStencilAttachment: {
          view: depthView,
          depthClearValue: 1.0,
          depthLoadOp: "clear",
          depthStoreOp: "store",
        },
      });

      pass.setPipeline(blockPipeline);
      pass.setBindGroup(0, blockGroup);
      pass.draw(36, scene.blockCount);

      if (progress < 0.68) {
        if (scene.grassCount > 0 && grassGroup) {
          pass.setPipeline(grassPipeline);
          pass.setBindGroup(0, grassGroup);
          pass.draw(3, scene.grassCount);
        }
        if (scene.branchCount > 0 && branchGroup) {
          pass.setPipeline(branchPipeline);
          pass.setBindGroup(0, branchGroup);
          pass.draw(48, scene.branchCount);
        }
        if (scene.flowerCount > 0 && flowerGroup) {
          pass.setPipeline(flowerPipeline);
          pass.setBindGroup(0, flowerGroup);
          pass.draw(108, scene.flowerCount);
        }
        if (scene.fallingPetalCount > 0 && fallingGroup && palette.seasonIndex !== 1) {
          pass.setPipeline(fallingPipeline);
          pass.setBindGroup(0, fallingGroup);
          pass.draw(108, scene.fallingPetalCount);
        }
        if (scene.butterflyCount > 0 && butterflyGroup && palette.seasonIndex === 1) {
          pass.setPipeline(butterflyPipeline);
          pass.setBindGroup(0, butterflyGroup);
          pass.draw(6, scene.butterflyCount);
        }
        if (scene.rainCount > 0 && rainGroup && palette.rainMode > 0.01) {
          pass.setPipeline(rainPipeline);
          pass.setBindGroup(0, rainGroup);
          pass.draw(6, scene.rainCount);
        }
      }

      pass.end();
      device!.queue.submit([encoder.finish()]);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      blockBuf?.destroy();
      grassBuf?.destroy();
      branchBuf?.destroy();
      flowerBuf?.destroy();
      fallingBuf?.destroy();
      rainBuf?.destroy();
      butterflyBuf?.destroy();
      uniformBuffer.destroy();
      depthTexture.destroy();
      ctx?.unconfigure?.();
      device?.destroy?.();
    },
  };
}

function writePaletteUniforms(target: Float32Array, p: TreeQrPalette, trunkSeed: number): void {
  target[7] = p.seasonIndex;
  target[8] = p.rainMode;
  target[9] = trunkSeed;
  target[10] = 0;
  target[11] = 0;

  target[12] = p.customTint[0];
  target[13] = p.customTint[1];
  target[14] = p.customTint[2];
  target[15] = p.customTint[3];

  target[16] = p.flatDarkCanopy[0];
  target[17] = p.flatDarkCanopy[1];
  target[18] = p.flatDarkCanopy[2];
  target[19] = 1;

  target[20] = p.flatDarkGrass[0];
  target[21] = p.flatDarkGrass[1];
  target[22] = p.flatDarkGrass[2];
  target[23] = 1;

  target[24] = p.flatLightStone[0];
  target[25] = p.flatLightStone[1];
  target[26] = p.flatLightStone[2];
  target[27] = 1;
}
