import type { TreeQrPalette, TreeQrScene } from "./tree-qr-scene.js";
import type { TreeQrRenderer } from "./tree-qr-webgpu.js";

const GLSL_PROJECTION = /* glsl */ `
uniform vec4 uParams; // x: aspect, y: time, z: progress, w: gridSize
uniform vec4 uMotion; // x: cameraBobX, y: cameraBobY, z: burstTime, w: seasonIndex

vec4 projectPos(vec3 p) {
  float prog = uParams.z;
  float swayIdle = sin(uParams.y * 0.22) * 0.014 * (1.0 - prog);
  float isoY = mix(0.78539816, 0.0, prog) + uMotion.x + swayIdle;
  float isoX = mix(0.55, 1.57079633, prog) + uMotion.y;
  float cy = cos(isoY);
  float sy = sin(isoY);
  float cx = cos(isoX);
  float sx = sin(isoX);

  float ry_x = p.x * cy - p.z * sy;
  float ry_z = p.x * sy + p.z * cy;
  float rx_y = p.y * cx - ry_z * sx;
  float rx_z = p.y * sx + ry_z * cx;

  float viewScale = mix(1.26, 1.74, prog);
  float ar = max(uParams.x, 0.01);
  float scaleX = viewScale / max(ar, 1.0);
  float scaleY = viewScale / max(1.0 / ar, 1.0);
  float yOff = mix(-0.22, 0.0, prog);

  float depth = clamp(-rx_z * 0.5, -0.999, 0.999);
  return vec4(ry_x * scaleX, (rx_y + yOff) * scaleY, depth, 1.0);
}
`;

const GLSL_TONEMAP = /* glsl */ `
vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

vec3 toSrgbSat(vec3 linearCol, float exposure, float sat) {
  vec3 mapped = acesFilm(linearCol * exposure);
  vec3 gamma = pow(mapped, vec3(1.0 / 2.2));
  float gray = dot(gamma, vec3(0.299, 0.587, 0.114));
  return clamp(mix(vec3(gray), gamma, sat), vec3(0.0), vec3(1.0));
}
`;

const GLSL_FLOWER_SHADE = /* glsl */ `
vec3 shadeBlossom(vec3 N, float t, float seed, float isLeaf, float isCenter, float season, vec4 customTint) {
  vec3 leafDark = vec3(0.22, 0.40, 0.20);
  vec3 leafMid = vec3(0.38, 0.56, 0.28);
  vec3 leafLight = vec3(0.54, 0.70, 0.36);
  vec3 leafOlive = vec3(0.46, 0.52, 0.26);

  if (season > 0.5 && season < 1.5) {
    leafDark = vec3(0.05, 0.20, 0.02);
    leafMid = vec3(0.11, 0.34, 0.04);
    leafLight = vec3(0.22, 0.50, 0.07);
    leafOlive = vec3(0.15, 0.38, 0.05);
  } else if (season > 1.5 && season < 2.5) {
    leafDark = vec3(0.48, 0.13, 0.04);
    leafMid = vec3(0.68, 0.26, 0.06);
    leafLight = vec3(0.84, 0.46, 0.10);
    leafOlive = vec3(0.76, 0.50, 0.08);
  } else if (season > 2.5) {
    leafDark = vec3(0.03, 0.14, 0.10);
    leafMid = vec3(0.07, 0.24, 0.18);
    leafLight = vec3(0.14, 0.36, 0.27);
    leafOlive = vec3(0.09, 0.27, 0.20);
  }

  vec3 shadeDeep = vec3(0.85, 0.24, 0.40);
  vec3 shadeMed = vec3(0.92, 0.42, 0.54);
  vec3 shadeLight = vec3(0.96, 0.60, 0.68);
  vec3 shadePale = vec3(0.98, 0.76, 0.82);
  vec3 shadeBlush = vec3(0.97, 0.66, 0.74);
  vec3 shadeWhite = vec3(0.99, 0.89, 0.92);
  vec3 stamenGold = vec3(0.94, 0.80, 0.34);

  vec3 baseCol = vec3(0.0);
  if (isLeaf > 0.5) {
    float lt = fract(seed * 5.17);
    vec3 l0 = leafDark;
    vec3 l1 = leafMid;
    if (lt < 0.35) { l0 = leafDark; l1 = leafMid; }
    else if (lt < 0.62) { l0 = leafMid; l1 = leafLight; }
    else if (lt < 0.85) { l0 = leafOlive; l1 = leafLight; }
    else { l0 = leafDark; l1 = leafOlive; }
    baseCol = mix(l0, l1, t);

    if (season > 2.5) {
      float clusterSnow = smoothstep(0.56, 0.86, fract(seed * 7.13));
      float snowCap = smoothstep(0.32, 0.84, N.y) * clusterSnow;
      baseCol = mix(baseCol, vec3(0.90, 0.94, 0.99), snowCap * 0.78);
      baseCol = mix(baseCol, vec3(0.78, 0.88, 0.97), t * clusterSnow * 0.24);
      if (fract(seed * 19.7) > 0.86) {
        baseCol = mix(vec3(0.72, 0.05, 0.12), vec3(0.95, 0.18, 0.28), t);
      }
    }
  } else if (isCenter > 0.5) {
    vec3 gold = stamenGold * (0.9 + fract(seed * 13.3) * 0.16);
    baseCol = mix(gold, mix(leafDark, leafMid, fract(seed * 5.17)), min(season, 1.0));
  } else {
    float tier = fract(seed * 7.31);
    vec3 p0 = shadeDeep;
    vec3 p1 = shadeMed;
    if (tier < 0.20) { p0 = shadeDeep; p1 = shadeMed; }
    else if (tier < 0.36) { p0 = shadeMed; p1 = shadeLight; }
    else if (tier < 0.52) { p0 = shadeLight; p1 = shadePale; }
    else if (tier < 0.68) { p0 = shadeBlush; p1 = shadePale; }
    else if (tier < 0.84) { p0 = shadePale; p1 = shadeWhite; }
    else { p0 = shadeDeep; p1 = shadeBlush; }
    baseCol = mix(p0, p1, t);
    float vein = 1.0 - (1.0 - abs(t - 0.5) * 2.0) * 0.08;
    baseCol *= vein;
  }

  float customStr = customTint.w;
  if (season < 0.5 && customStr > 0.01 && isLeaf < 0.5 && isCenter < 0.5) {
    vec3 ccLin = pow(max(customTint.rgb, vec3(0.001)), vec3(2.0));
    float luma = dot(baseCol, vec3(0.299, 0.587, 0.114));
    float delta = luma - 0.68;
    vec3 tinted = clamp(ccLin * (0.68 + delta * 1.35) + vec3(max(delta, 0.0) * 0.14), vec3(0.01), vec3(1.0));
    baseCol = mix(baseCol, tinted, customStr);
  }

  vec3 sunDir = normalize(vec3(-0.41, 0.86, -0.30));
  float ndl = max(dot(N, sunDir), 0.0);
  float sssBack = max(dot(-N, sunDir), 0.0);
  vec3 sssCol = mix(vec3(1.0, 0.62, 0.72), vec3(0.55, 0.84, 0.36), isLeaf);
  if (season < 0.5 && customStr > 0.01 && isLeaf < 0.5) {
    sssCol = mix(sssCol, customTint.rgb * 0.9 + vec3(0.15), customStr);
  } else if (season > 1.5 && season < 2.5) {
    sssCol = vec3(1.0, 0.58, 0.22);
  } else if (season > 2.5) {
    sssCol = vec3(0.84, 0.92, 1.0);
  }
  vec3 subsurface = sssBack * 0.24 * sssCol;
  vec3 skyContrib = max(N.y, 0.0) * 0.14 * vec3(0.92, 0.90, 0.94);
  float underside = mix(0.62, 1.0, max(N.y, 0.0)) * mix(0.91, 1.0, fract(seed * 11.3));
  vec3 viewDir = normalize(vec3(0.40, 0.60, 0.70));
  vec3 rim = pow(1.0 - max(dot(N, viewDir), 0.0), 3.0) * 0.10 * vec3(1.0, 0.92, 0.94);

  vec3 lit = baseCol * underside * (vec3(0.30, 0.30, 0.32) + vec3(1.22) * ndl * 0.88) + subsurface + skyContrib + rim;
  float sat = season > 2.5 ? 1.48 : 1.65;
  return toSrgbSat(lit, 1.06, sat);
}
`;

const GLSL_FLOWER_MESH_FN = /* glsl */ `
vec3 rotateRodrigues(vec3 v, float axX, float axZ, float c, float s) {
  float dotAO = axX * v.x + axZ * v.z;
  float cx = -axZ * v.y;
  float cy = axZ * v.x - axX * v.z;
  float cz = axX * v.y;
  return vec3(
    v.x * c + cx * s + axX * dotAO * (1.0 - c),
    v.y * c + cy * s,
    v.z * c + cz * s + axZ * dotAO * (1.0 - c)
  );
}
`;

function createUnitCubeInterleaved(): Float32Array {
  const faces: readonly (readonly [readonly [number, number, number], readonly (readonly [number, number, number])[]])[] = [
    [[0, 1, 0], [[-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]]],
    [[0, -1, 0], [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [0.5, -0.5, -0.5]]],
    [[0, 0, 1], [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5]]],
    [[0, 0, -1], [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5]]],
    [[1, 0, 0], [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5]]],
    [[-1, 0, 0], [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5]]],
  ];
  const out = new Float32Array(36 * 6);
  let i = 0;
  for (const [n, verts] of faces) {
    for (const v of verts) {
      out[i++] = v[0];
      out[i++] = v[1];
      out[i++] = v[2];
      out[i++] = n[0];
      out[i++] = n[1];
      out[i++] = n[2];
    }
  }
  return out;
}

function createOctPrismUv(): Float32Array {
  const out = new Float32Array(48 * 2);
  const corners: readonly (readonly [number, number])[] = [
    [0, 0], [1, 0], [0, 1],
    [0, 1], [1, 0], [1, 1],
  ];
  let idx = 0;
  for (let side = 0; side < 8; side += 1) {
    for (const [cx, cy] of corners) {
      out[idx++] = (side + cx) * (Math.PI / 4);
      out[idx++] = cy;
    }
  }
  return out;
}

/** Precomputed 108-vertex table for 3D 5-petal blossom / 3-petal leaf: [petalOrSliceIdx, tOrRing, sideOrTv, isCenter] */
function createFlowerMeshTable(): Float32Array {
  const out = new Float32Array(108 * 4);
  let idx = 0;
  const triDefs: readonly (readonly [number, number])[] = [
    [0, -1], [0, 1], [1, -1],
    [1, -1], [0, 1], [1, 1],
  ];
  for (let petal = 0; petal < 5; petal += 1) {
    for (let seg = 0; seg < 3; seg += 1) {
      for (const [dr, side] of triDefs) {
        out[idx++] = petal;
        out[idx++] = (seg + dr) / 3;
        out[idx++] = side;
        out[idx++] = 0;
      }
    }
  }
  for (let tri = 0; tri < 6; tri += 1) {
    out[idx++] = tri;
    out[idx++] = 0;
    out[idx++] = 0; // center apex
    out[idx++] = 1;

    out[idx++] = tri;
    out[idx++] = 1;
    out[idx++] = 1; // rim vertex A
    out[idx++] = 1;

    out[idx++] = tri + 1;
    out[idx++] = 1;
    out[idx++] = 2; // rim vertex B
    out[idx++] = 1;
  }
  return out;
}

const BLOCK_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec4 aBlock;
${GLSL_PROJECTION}
out vec3 vNorm;
out float vKind;
out float vSeed;
out vec2 vCoord;
void main() {
  float gs = uParams.w;
  float cell = 1.0 / gs;
  float cx = (aBlock.x + 0.5) * cell - 0.5;
  float cz = (aBlock.y + 0.5) * cell - 0.5;
  float plinthH = mix(0.042, 0.008, uParams.z);
  vec3 wp = vec3(cx + aPos.x * cell * 1.004, (aPos.y - 0.5) * plinthH, cz + aPos.z * cell * 1.004);
  gl_Position = projectPos(wp);
  vNorm = aNorm;
  vKind = aBlock.z;
  vSeed = aBlock.w;
  vCoord = vec2(cx, cz);
}
`;

const BLOCK_FS = `#version 300 es
precision highp float;
uniform vec4 uParams;
uniform vec4 uMotion;
uniform vec4 uEnv;
uniform vec4 uCustomTint;
uniform vec3 uFlatDarkCanopy;
uniform vec3 uFlatDarkGrass;
uniform vec3 uFlatLightStone;
in vec3 vNorm;
in float vKind;
in float vSeed;
in vec2 vCoord;
out vec4 fragColor;
${GLSL_TONEMAP}
void main() {
  float prog = uParams.z;
  float season = uMotion.w;
  vec3 N = normalize(vNorm);
  vec3 sunDir = normalize(vec3(-0.41, 0.86, -0.30));
  float ndl = max(dot(N, sunDir), 0.0);
  int kind = int(vKind + 0.5);
  float n1 = vSeed;
  float n2 = fract(sin(vCoord.x * 91.7 + vCoord.y * 57.3 + n1 * 37.1) * 43758.5);
  float n3 = fract(sin(vCoord.x * 41.3 - vCoord.y * 83.9 + n1 * 19.7) * 43758.5);

  float shDist = length(vCoord - vec2(0.055, 0.055));
  float shadowT = 1.0 - smoothstep(0.07, 0.45, shDist);
  float trunkAO = (1.0 - smoothstep(0.0, 0.12, length(vCoord))) * 0.18;
  float treeShadow = 1.0 - (shadowT * 0.28 + trunkAO) * (1.0 - prog);

  vec3 stoneLight = vec3(0.78, 0.74, 0.66);
  vec3 stoneMid = vec3(0.57, 0.53, 0.46);
  vec3 stoneDark = vec3(0.41, 0.38, 0.32);
  if (season > 0.5 && season < 1.5) {
    stoneLight = vec3(0.75, 0.71, 0.62);
    stoneMid = vec3(0.54, 0.50, 0.43);
    stoneDark = vec3(0.39, 0.35, 0.29);
  } else if (season > 2.5) {
    stoneLight = vec3(0.68, 0.73, 0.79);
    stoneMid = vec3(0.50, 0.55, 0.62);
    stoneDark = vec3(0.36, 0.41, 0.48);
  }

  vec3 stone = n1 < 0.42
    ? mix(stoneLight, stoneMid, n1 / 0.42)
    : mix(stoneMid, stoneDark, (n1 - 0.42) / 0.58);
  stone = stone * (0.88 + n2 * 0.24) * treeShadow;

  float underCanopy = step(length(vCoord), 0.44);
  float speck = n3 * underCanopy;
  if (season < 0.5) {
    vec3 pTint = mix(vec3(0.92, 0.72, 0.74), uCustomTint.rgb * 0.85 + vec3(0.15), uCustomTint.w * 0.6);
    stone = mix(stone, pTint, step(0.84, speck) * 0.35);
  } else if (season < 1.5) {
    stone = mix(stone, vec3(0.50, 0.66, 0.36), step(0.90, speck) * 0.22);
  } else if (season < 2.5) {
    vec3 leafTint = mix(vec3(0.86, 0.50, 0.14), vec3(0.72, 0.32, 0.08), n1);
    stone = mix(stone, leafTint, step(0.74, speck) * 0.45);
  } else {
    stone = mix(stone, vec3(0.94, 0.96, 0.99), step(0.68, speck) * 0.42);
  }

  vec3 albedo = stone;
  if (N.y > 0.5) {
    if (kind == 2) {
      vec3 gBase = mix(vec3(0.14, 0.38, 0.08), vec3(0.26, 0.52, 0.14), n1);
      if (season > 0.5 && season < 1.5) {
        gBase = mix(vec3(0.06, 0.24, 0.02), vec3(0.16, 0.40, 0.05), n1);
      } else if (season > 1.5 && season < 2.5) {
        gBase = mix(vec3(0.46, 0.28, 0.08), vec3(0.68, 0.42, 0.12), n1);
      } else if (season > 2.5) {
        gBase = mix(vec3(0.46, 0.46, 0.42), vec3(0.80, 0.85, 0.90), n1);
      }
      albedo = gBase;
    }
  } else {
    vec3 sideBase = mix(vec3(0.72, 0.69, 0.64), vec3(0.84, 0.81, 0.76), n1);
    albedo = sideBase * (0.64 + ndl * 0.36);
  }

  vec3 litLinear = albedo * (vec3(0.32, 0.32, 0.34) + vec3(1.18) * ndl * 0.84 + vec3(0.10) * max(N.y, 0.0));
  vec3 col3d = toSrgbSat(litLinear, 1.12, 1.18);

  float rainVis = uEnv.x * (1.0 - prog);
  if (rainVis > 0.01 && N.y > 0.5) {
    vec3 viewDir = normalize(vec3(0.40, 0.62, 0.68));
    vec3 halfVec = normalize(sunDir + viewDir);
    float spec = pow(max(dot(N, halfVec), 0.0), 28.0) * 0.14 * rainVis;
    col3d = col3d * mix(1.0, 0.90, rainVis) + vec3(spec);

    vec2 gPos = vCoord * uParams.w;
    vec2 c1 = vec2(sin(uParams.y * 0.8 + n1 * 6.0) * 5.0, cos(uParams.y * 0.7 + n2 * 5.0) * 5.0);
    vec2 c2 = vec2(cos(uParams.y * 0.6 + n2 * 8.0) * 6.0, sin(uParams.y * 0.9 + n1 * 7.0) * 6.0);
    float r1 = sin(length(gPos - c1) * 3.8 - uParams.y * 6.5) * 0.5 + 0.5;
    float r2 = sin(length(gPos - c2) * 3.2 - uParams.y * 5.4) * 0.5 + 0.5;
    float ripple = (smoothstep(0.55, 0.85, r1) + smoothstep(0.55, 0.85, r2)) * 0.022 * rainVis;
    col3d = clamp(col3d + vec3(ripple * 0.82, ripple * 0.88, ripple), vec3(0.0), vec3(1.0));
  }

  vec3 flatCol = uFlatLightStone;
  if (kind == 1) {
    flatCol = uFlatDarkCanopy * (0.86 + n1 * 0.14);
  } else if (kind == 2) {
    flatCol = uFlatDarkGrass * (0.86 + n1 * 0.14);
  }
  float flatBlend = smoothstep(0.28, 0.92, prog) * step(0.5, N.y);
  fragColor = vec4(mix(col3d, flatCol, flatBlend), 1.0);
}
`;

const GRASS_VS = `#version 300 es
precision highp float;
layout(location=0) in float aBladeVert;
layout(location=1) in vec4 aGrass;
${GLSL_PROJECTION}
out float vTipT;
out float vNormY;
out float vSeed;
void main() {
  float prog = uParams.z;
  float vis = smoothstep(0.0, 0.35, 1.0 - prog);
  float bx = aGrass.x;
  float bz = aGrass.y;
  float seed = aGrass.z;
  float bladeH = max(aGrass.w, 0.026) * vis;

  float ang = seed * 6.2831853;
  float ca = cos(ang);
  float sa = sin(ang);
  float hw = 0.0052 * vis;

  float t = uParams.y;
  float tiltX = (seed - 0.5) * 0.42;
  float tiltZ = (fract(seed * 7.13) - 0.5) * 0.42;
  float windX = sin(t * 0.9 + bx * 8.0 + bz * 5.0) * 0.12 + sin(t * 2.1 + bx * 22.0) * 0.03;
  float windZ = sin(t * 0.7 + bz * 7.0 + bx * 4.0) * 0.08;
  float tipOffX = (tiltX + windX) * bladeH * 1.45;
  float tipOffZ = (tiltZ + windZ) * bladeH * 1.45;
  float droop = bladeH * seed * 0.14;

  vec3 p;
  if (aBladeVert < 0.5) {
    p = vec3(bx - hw * ca, 0.0, bz - hw * sa);
    vTipT = 0.0;
    vNormY = 0.35;
  } else if (aBladeVert < 1.5) {
    p = vec3(bx + hw * ca, 0.0, bz + hw * sa);
    vTipT = 0.0;
    vNormY = 0.35;
  } else {
    p = vec3(bx + tipOffX, bladeH - droop, bz + tipOffZ);
    vTipT = 1.0;
    vNormY = 0.92;
  }
  gl_Position = projectPos(p);
  vSeed = seed;
}
`;

const GRASS_FS = `#version 300 es
precision highp float;
uniform vec4 uMotion;
uniform vec4 uCustomTint;
in float vTipT;
in float vNormY;
in float vSeed;
out vec4 fragColor;
${GLSL_TONEMAP}
void main() {
  float season = uMotion.w;
  vec3 darkGreen = vec3(0.11, 0.32, 0.06);
  vec3 midGreen = vec3(0.22, 0.50, 0.11);
  vec3 lightGreen = vec3(0.36, 0.62, 0.18);
  vec3 mossGreen = vec3(0.28, 0.42, 0.14);
  vec3 coralPink = vec3(0.84, 0.38, 0.46);
  vec3 dustyRose = vec3(0.68, 0.34, 0.40);
  vec3 yellowFlw = vec3(0.82, 0.72, 0.20);
  vec3 whiteFlw = vec3(0.92, 0.90, 0.84);
  vec3 lavender = vec3(0.62, 0.46, 0.72);

  if (season < 0.5 && uCustomTint.w > 0.01) {
    vec3 cc = uCustomTint.rgb;
    coralPink = mix(coralPink, cc * 0.95 + vec3(0.08), uCustomTint.w * 0.75);
    dustyRose = mix(dustyRose, cc * 0.70 + vec3(0.06), uCustomTint.w * 0.75);
  } else if (season > 0.5 && season < 1.5) {
    darkGreen = vec3(0.04, 0.18, 0.02);
    midGreen = vec3(0.09, 0.32, 0.03);
    lightGreen = vec3(0.18, 0.44, 0.05);
    mossGreen = vec3(0.11, 0.26, 0.03);
    coralPink = vec3(0.14, 0.32, 0.04);
    dustyRose = vec3(0.09, 0.24, 0.03);
    yellowFlw = vec3(0.56, 0.58, 0.12);
    whiteFlw = vec3(0.70, 0.74, 0.48);
    lavender = vec3(0.20, 0.34, 0.09);
  } else if (season > 1.5 && season < 2.5) {
    darkGreen = vec3(0.42, 0.24, 0.07);
    midGreen = vec3(0.58, 0.34, 0.09);
    lightGreen = vec3(0.76, 0.48, 0.12);
    mossGreen = vec3(0.50, 0.30, 0.08);
    coralPink = vec3(0.68, 0.28, 0.09);
    dustyRose = vec3(0.58, 0.30, 0.10);
    yellowFlw = vec3(0.84, 0.60, 0.14);
    whiteFlw = vec3(0.78, 0.66, 0.42);
    lavender = vec3(0.56, 0.34, 0.16);
  } else if (season > 2.5) {
    darkGreen = vec3(0.34, 0.32, 0.26);
    midGreen = vec3(0.48, 0.46, 0.38);
    lightGreen = vec3(0.68, 0.66, 0.58);
    mossGreen = vec3(0.40, 0.39, 0.32);
    coralPink = vec3(0.64, 0.62, 0.58);
    dustyRose = vec3(0.54, 0.52, 0.48);
    yellowFlw = vec3(0.82, 0.20, 0.24);
    whiteFlw = vec3(0.94, 0.96, 0.99);
    lavender = vec3(0.60, 0.62, 0.66);
  }

  float tier = fract(vSeed * 7.31);
  vec3 baseCol = darkGreen;
  vec3 tipCol = midGreen;
  if (tier < 0.22) { baseCol = darkGreen; tipCol = midGreen; }
  else if (tier < 0.42) { baseCol = midGreen; tipCol = lightGreen; }
  else if (tier < 0.55) { baseCol = mossGreen; tipCol = lightGreen; }
  else if (tier < 0.68) { baseCol = dustyRose; tipCol = coralPink; }
  else if (tier < 0.77) { baseCol = midGreen; tipCol = coralPink; }
  else if (tier < 0.85) { baseCol = midGreen; tipCol = yellowFlw; }
  else if (tier < 0.93) { baseCol = mossGreen; tipCol = whiteFlw; }
  else { baseCol = dustyRose; tipCol = lavender; }

  vec3 col = mix(baseCol, tipCol, vTipT);
  if (season > 2.5) {
    col = mix(col, vec3(0.92, 0.95, 0.99), vTipT * 0.45);
  }

  vec3 sunDir = normalize(vec3(-0.41, 0.86, -0.30));
  vec3 N = normalize(vec3(0.0, vNormY, 0.3));
  float ndl = max(dot(N, sunDir), 0.0);
  vec3 lit = col * (vec3(0.24, 0.26, 0.20) + vec3(1.20) * ndl * 0.86);
  fragColor = vec4(toSrgbSat(lit, 1.12, 1.52), 1.0);
}
`;

const BRANCH_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aOct;
layout(location=1) in vec4 aSegA;
layout(location=2) in vec4 aSegB;
layout(location=3) in vec4 aSegInfo;
${GLSL_PROJECTION}
out vec3 vNorm;
out float vDepth;
out float vSeed;
out float vRingT;
void main() {
  float vis = smoothstep(0.0, 0.42, 1.0 - uParams.z);
  vec3 p0 = aSegA.xyz;
  vec3 p1 = aSegB.xyz;
  float r0 = aSegA.w * vis;
  float r1 = aSegB.w * vis;
  float depth = aSegInfo.x;

  vec3 dir = normalize((p1 - p0) + vec3(0.0, 0.0001, 0.0));
  vec3 refUp = abs(dir.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 right = normalize(cross(dir, refUp));
  vec3 fwd = normalize(cross(right, dir));
  vec3 radial = right * cos(aOct.x) + fwd * sin(aOct.x);
  vec3 center = mix(p0, p1, aOct.y);
  float rad = mix(r0, r1, aOct.y);

  float windAmp = min(depth / 4.0, 1.0) * 0.012 * vis;
  float windX = (sin(uParams.y * 0.65 + center.x * 12.0 + center.z * 8.0) + sin(uParams.y * 1.5 + center.y * 16.0) * 0.25) * windAmp;
  float windZ = sin(uParams.y * 0.5 + center.z * 10.0) * windAmp * 0.65;
  vec3 wp = (center + radial * rad + vec3(windX, 0.0, windZ)) * vec3(1.0, vis, 1.0);

  gl_Position = projectPos(wp);
  vNorm = radial;
  vDepth = depth;
  vSeed = aSegInfo.y;
  vRingT = aOct.y;
}
`;

const BRANCH_FS = `#version 300 es
precision highp float;
uniform vec4 uEnv;
in vec3 vNorm;
in float vDepth;
in float vSeed;
in float vRingT;
out vec4 fragColor;
${GLSL_TONEMAP}
void main() {
  vec3 N = normalize(vNorm);
  float depthT = min(vDepth / 5.0, 1.0);
  float ts = uEnv.y;

  vec3 barkDark = vec3(0.28, 0.15, 0.08);
  vec3 barkBase = vec3(0.45, 0.26, 0.14);
  vec3 barkLight = vec3(0.60, 0.38, 0.22);
  vec3 bark = mix(barkBase, barkLight, depthT * 0.55);

  float n1 = fract(sin(vSeed * 43.7 + vDepth * 17.3) * 43758.5);
  float n2 = fract(sin(vSeed * 73.1 + vDepth * 31.1 + 127.1) * 43758.5);
  float gAng = atan(N.z, N.x);
  float groove = (sin(gAng * (8.0 + ts * 6.0) + n1 * 3.0) * 0.5 + 0.5) * 0.22 + 0.78;
  float ring = sin(vRingT * (18.0 + ts * 8.0) + n2 * 6.0) * 0.11 + 0.89;
  float knot = smoothstep(0.87, 0.96, sin(vSeed * 47.3 + vRingT * 13.0 + gAng * 3.0)) * 0.12;
  bark = max(mix(barkDark, bark, 0.74 + n1 * 0.26) * groove * ring - vec3(knot), vec3(0.06));

  vec3 sunDir = normalize(vec3(-0.41, 0.86, -0.30));
  float ndl = max(dot(N, sunDir) * 0.68 + 0.32, 0.0);
  vec3 back = max(dot(-N, sunDir), 0.0) * depthT * 0.08 * vec3(0.65, 0.36, 0.22);
  float ao = 0.78 + depthT * 0.22;
  vec3 lit = bark * (vec3(0.36, 0.34, 0.35) + vec3(1.15) * ndl * 0.78) * ao + back;
  fragColor = vec4(toSrgbSat(lit, 1.06, 1.24), 1.0);
}
`;

const FLOWER_VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 aMesh;   // x: petal/slice idx, y: t, z: side/tv, w: isCenter
layout(location=1) in vec4 aFlower; // x, y, z, packedSeed
${GLSL_PROJECTION}
${GLSL_FLOWER_MESH_FN}
out vec3 vNorm;
out float vPetalT;
out float vPackedSeed;
out float vIsCenter;
void main() {
  float prog = uParams.z;
  float season = uMotion.w;
  float vis = smoothstep(0.0, 0.58, 1.0 - prog);
  vNorm = vec3(0.0, 1.0, 0.0);
  vPetalT = 0.0;
  vPackedSeed = aFlower.w;
  vIsCenter = aMesh.w;

  if (vis < 0.01) {
    gl_Position = vec4(0.0, 0.0, -10.0, 1.0);
    return;
  }

  float origIsLeaf = step(1.0, aFlower.w);
  float seed = aFlower.w - origIsLeaf;
  float isLeaf = season > 0.5 ? 1.0 : origIsLeaf;
  float isGround = step(aFlower.y, 0.025);

  if (season > 1.5 && season < 2.5 && isGround < 0.5 && fract(seed * 4.37) < 0.32) {
    gl_Position = vec4(0.0, 0.0, -10.0, 1.0);
    return;
  }
  if (season > 0.5 && season < 1.5 && isGround > 0.5 && fract(seed * 7.13) < 0.72) {
    gl_Position = vec4(0.0, 0.0, -10.0, 1.0);
    return;
  }

  float time = uParams.y;
  float windFactor = (1.0 - isGround) * vis;
  float swayX = (sin(time * 0.55 + aFlower.x * 7.0 + aFlower.z * 5.0) * 0.016 + sin(time * 1.3 + aFlower.x * 18.0) * 0.005) * windFactor;
  float swayZ = sin(time * 0.45 + aFlower.z * 7.0 + aFlower.x * 4.0) * 0.011 * windFactor;

  float baseScale = (0.029 + seed * 0.015) * vis * (isGround > 0.5 ? 0.78 : 1.0);
  float petalLen = mix(baseScale * 0.90, baseScale * 1.32, isLeaf);
  float petalWid = mix(baseScale * 0.44, baseScale * 0.24, isLeaf);
  float curlH = mix(0.0075, 0.0040, isLeaf) * vis;
  float centerR = mix(0.0052, 0.0020, isLeaf) * vis;
  float baseRot = seed * 6.2831853;

  vec3 offset = vec3(0.0);
  vec3 norm = vec3(0.0, 1.0, 0.0);
  if (aMesh.w < 0.5) {
    float pAng = aMesh.x * 1.256637 + baseRot;
    float ca = cos(pAng);
    float sa = sin(pAng);
    float pScale = (isLeaf > 0.5 && aMesh.x >= 2.5) ? 0.0 : 1.0;
    float t = aMesh.y;
    vPetalT = t;
    float dist = t * petalLen * pScale;
    float hw = petalWid * sin(t * 3.14159265) * sqrt(max(0.0, 1.0 - t * 0.32)) * pScale;
    float curl = curlH * 4.0 * t * (1.0 - t);
    offset = vec3(dist * ca + aMesh.z * hw * (-sa), curl, dist * sa + aMesh.z * hw * ca);
    float slope = curlH * 4.0 * (1.0 - 2.0 * t);
    norm = normalize(vec3(-slope * ca + aMesh.z * 0.22 * sa, 1.0, -slope * sa - aMesh.z * 0.22 * ca));
  } else {
    float elev = curlH * 0.82;
    if (aMesh.z < 0.5) {
      offset = vec3(0.0, elev, 0.0);
    } else {
      float ang = aMesh.x * 1.04719755 + baseRot;
      offset = vec3(cos(ang) * centerR, elev * 0.88, sin(ang) * centerR);
    }
  }

  float tiltAngle = isGround > 0.5 ? 0.04 : (seed * 0.36 + 0.08) * (1.0 - isLeaf * 0.35);
  float tiltDir = seed * 19.91;
  float tc = cos(tiltAngle);
  float ts = sin(tiltAngle);
  float axX = cos(tiltDir);
  float axZ = sin(tiltDir);

  vec3 rotOff = rotateRodrigues(offset, axX, axZ, tc, ts) * vis;
  vec3 rotN = normalize(rotateRodrigues(norm, axX, axZ, tc, ts));
  vec3 wp = vec3(aFlower.x + swayX, aFlower.y * mix(1.0, 0.15, prog), aFlower.z + swayZ) + rotOff;

  gl_Position = projectPos(wp);
  vNorm = rotN;
}
`;

const FLOWER_FS = `#version 300 es
precision highp float;
uniform vec4 uMotion;
uniform vec4 uCustomTint;
in vec3 vNorm;
in float vPetalT;
in float vPackedSeed;
in float vIsCenter;
out vec4 fragColor;
${GLSL_TONEMAP}
${GLSL_FLOWER_SHADE}
void main() {
  float season = uMotion.w;
  float origIsLeaf = step(1.0, vPackedSeed);
  float seed = vPackedSeed - origIsLeaf;
  float isLeaf = season > 0.5 ? 1.0 : origIsLeaf;
  fragColor = vec4(shadeBlossom(normalize(vNorm), vPetalT, seed, isLeaf, vIsCenter, season, uCustomTint), 1.0);
}
`;

const FALLING_VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 aMesh;
layout(location=1) in vec4 aPetal;
${GLSL_PROJECTION}
${GLSL_FLOWER_MESH_FN}
out vec3 vNorm;
out float vPetalT;
out float vSeed;
out float vIsCenter;
void main() {
  float prog = uParams.z;
  float season = uMotion.w;
  float seed = aPetal.w;
  float vis = smoothstep(0.0, 0.42, 1.0 - prog);
  vNorm = vec3(0.0, 1.0, 0.0);
  vPetalT = 0.0;
  vSeed = seed;
  vIsCenter = aMesh.w;

  if (vis < 0.01 || (season > 0.5 && season < 1.5)) {
    gl_Position = vec4(0.0, 0.0, -10.0, 1.0);
    return;
  }

  float time = uParams.y;
  float cyclePeriod = 7.5 + seed * 5.5;
  float cycleT = fract((time + seed * 83.0) / cyclePeriod);
  float fade = smoothstep(0.0, 0.06, cycleT) * (1.0 - smoothstep(0.92, 1.0, cycleT)) * vis;
  if (fade < 0.01) {
    gl_Position = vec4(0.0, 0.0, -10.0, 1.0);
    return;
  }

  float fallY = mix(aPetal.y, 0.012, cycleT);
  float driftX = sin(time * 0.55 + seed * 6.0) * 0.065 * cycleT + sin(time * 1.3 + seed * 14.0) * 0.018 * cycleT;
  float driftZ = sin(time * 0.42 + seed * 9.0) * 0.045 * cycleT + cos(time * 0.9 + seed * 4.0) * 0.014 * cycleT;

  float burstAge = time - uMotion.z;
  float burstInt = smoothstep(2.2, 0.0, burstAge) * step(0.0, uMotion.z);
  float bAng = seed * 18.85 + float(gl_InstanceID) * 3.88;
  float bRad = burstInt * 0.22 * (0.45 + seed * 0.55);
  vec3 center = vec3(
    aPetal.x + driftX + cos(bAng) * bRad,
    fallY + burstInt * burstInt * 0.10 * (0.4 + seed * 0.6),
    aPetal.z + driftZ + sin(bAng) * bRad
  );

  float isLeaf = (season > 1.5 && season < 2.5) ? 1.0 : 0.0;
  float fScale = (0.020 + seed * 0.012) * fade;
  float pLen = mix(fScale * 0.88, fScale * 1.25, isLeaf);
  float pWid = mix(fScale * 0.42, fScale * 0.25, isLeaf);
  float curlH = 0.0055 * fade;
  float cRad = 0.0038 * fade;
  float baseRot = seed * 6.283 + time * (0.9 + seed * 1.3);

  vec3 offset = vec3(0.0);
  vec3 norm = vec3(0.0, 1.0, 0.0);
  if (aMesh.w < 0.5) {
    float pAng = aMesh.x * 1.256637 + baseRot;
    float ca = cos(pAng);
    float sa = sin(pAng);
    float pScale = (isLeaf > 0.5 && aMesh.x >= 2.5) ? 0.0 : 1.0;
    float t = aMesh.y;
    vPetalT = t;
    float dist = t * pLen * pScale;
    float hw = pWid * sin(t * 3.14159265) * sqrt(max(0.0, 1.0 - t * 0.32)) * pScale;
    float curl = curlH * 4.0 * t * (1.0 - t);
    offset = vec3(dist * ca + aMesh.z * hw * (-sa), curl, dist * sa + aMesh.z * hw * ca);
    float slope = curlH * 4.0 * (1.0 - 2.0 * t);
    norm = normalize(vec3(-slope * ca + aMesh.z * 0.22 * sa, 1.0, -slope * sa - aMesh.z * 0.22 * ca));
  } else {
    float elev = curlH * 0.82;
    if (aMesh.z < 0.5) {
      offset = vec3(0.0, elev, 0.0);
    } else {
      float ang = aMesh.x * 1.04719755 + baseRot;
      offset = vec3(cos(ang) * cRad, elev * 0.88, sin(ang) * cRad);
    }
  }

  float tiltAngle = 0.35 + cycleT * 1.4 + sin(time * 1.1 + seed * 7.0) * 0.45;
  float tiltDir = time * (0.6 + seed * 0.9) + seed * 6.283;
  float tc = cos(tiltAngle);
  float ts = sin(tiltAngle);
  float axX = cos(tiltDir);
  float axZ = sin(tiltDir);

  gl_Position = projectPos(center + rotateRodrigues(offset, axX, axZ, tc, ts));
  vNorm = normalize(rotateRodrigues(norm, axX, axZ, tc, ts));
}
`;

const FALLING_FS = `#version 300 es
precision highp float;
uniform vec4 uMotion;
uniform vec4 uCustomTint;
in vec3 vNorm;
in float vPetalT;
in float vSeed;
in float vIsCenter;
out vec4 fragColor;
${GLSL_TONEMAP}
${GLSL_FLOWER_SHADE}
void main() {
  float season = uMotion.w;
  if (season > 2.5) {
    vec3 snow = mix(vec3(0.86, 0.92, 0.99), vec3(1.0, 1.0, 1.0), vPetalT);
    fragColor = vec4(snow, 1.0);
    return;
  }
  float isLeaf = (season > 1.5 && season < 2.5) ? 1.0 : 0.0;
  fragColor = vec4(shadeBlossom(normalize(vNorm), vPetalT, vSeed, isLeaf, vIsCenter, season, uCustomTint), 1.0);
}
`;

const RAIN_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aQuad;
layout(location=1) in vec4 aRain;
uniform vec4 uEnv;
${GLSL_PROJECTION}
out float vAlpha;
void main() {
  float vis = smoothstep(0.0, 0.32, 1.0 - uParams.z) * uEnv.x;
  vAlpha = 0.0;
  if (vis < 0.01) {
    gl_Position = vec4(0.0, 0.0, -10.0, 1.0);
    return;
  }
  float seed = aRain.w;
  float speed = 1.6 + seed * 1.1;
  float cycleT = fract((uParams.y * speed + aRain.z * 10.0) * 0.36);
  float dropY = mix(1.05, 0.02, cycleT);
  float bx = aRain.x + 0.028 * cycleT;
  float bz = aRain.y + 0.014 * cycleT;
  float sLen = 0.082 + seed * 0.052;
  float sWid = 0.0028;
  float fade = smoothstep(0.0, 0.12, cycleT) * (1.0 - smoothstep(0.84, 1.0, cycleT));
  vAlpha = fade * vis * (0.20 + seed * 0.14);
  gl_Position = projectPos(vec3(bx + aQuad.x * sWid - aQuad.y * 0.006, dropY + aQuad.y * sLen, bz));
}
`;

const RAIN_FS = `#version 300 es
precision highp float;
in float vAlpha;
out vec4 fragColor;
void main() {
  if (vAlpha < 0.01) { discard; }
  vec3 col = vec3(0.62, 0.68, 0.78);
  fragColor = vec4(col * vAlpha, vAlpha);
}
`;

const BUTTERFLY_VS = `#version 300 es
precision highp float;
layout(location=0) in float aVertIdx;
layout(location=1) in vec4 aButterfly;
${GLSL_PROJECTION}
out float vWingT;
out float vSeed;
void main() {
  float prog = uParams.z;
  float season = uMotion.w;
  float summerVis = 1.0 - abs(season - 1.0);
  float vis = smoothstep(0.0, 0.40, 1.0 - prog) * smoothstep(0.0, 0.5, summerVis);
  vWingT = 0.0;
  vSeed = aButterfly.w;
  if (vis < 0.01) {
    gl_Position = vec4(0.0, 0.0, -10.0, 1.0);
    return;
  }

  float t = uParams.y;
  float seed = aButterfly.w;
  float orbitAngle = t * aButterfly.y + seed * 6.2831853;
  float wobble = sin(t * 2.4 + seed * 8.0) * 0.32;
  float bobY = sin(t * 1.9 + seed * 5.0) * 0.055;
  float cx = cos(orbitAngle + wobble) * aButterfly.x;
  float cz = sin(orbitAngle + wobble) * aButterfly.x;
  float cy = aButterfly.z + bobY;

  float dirX = -sin(orbitAngle + wobble);
  float dirZ = cos(orbitAngle + wobble);
  float perpX = dirZ;
  float perpZ = -dirX;

  float flapAngle = abs(sin(t * (10.0 + seed * 7.0) + seed * 10.0)) * 0.72 + 0.14;
  float span = (0.040 + seed * 0.016) * vis;
  float wLen = (0.036 + seed * 0.012) * vis;
  float wingSign = aVertIdx >= 2.5 ? 1.0 : -1.0;
  float wv = mod(aVertIdx, 3.0);

  vec3 wp = vec3(cx, cy, cz);
  if (wv > 0.5 && wv < 1.5) {
    float up = sin(flapAngle) * span * 0.74;
    float outW = cos(flapAngle) * span;
    wp = vec3(cx + perpX * outW * wingSign + dirX * wLen * 0.62, cy + up, cz + perpZ * outW * wingSign + dirZ * wLen * 0.62);
    vWingT = 1.0;
  } else if (wv >= 1.5) {
    float up = sin(flapAngle) * span * 0.42;
    float outW = cos(flapAngle) * span * 0.88;
    wp = vec3(cx + perpX * outW * wingSign - dirX * wLen * 0.62, cy + up, cz + perpZ * outW * wingSign - dirZ * wLen * 0.62);
    vWingT = 0.7;
  }
  gl_Position = projectPos(wp);
}
`;

const BUTTERFLY_FS = `#version 300 es
precision highp float;
in float vWingT;
in float vSeed;
out vec4 fragColor;
${GLSL_TONEMAP}
void main() {
  float tier = fract(vSeed * 3.17);
  vec3 w0 = vec3(0.06, 0.24, 0.88);
  vec3 w1 = vec3(0.22, 0.56, 1.0);
  if (tier >= 0.25 && tier < 0.50) {
    w0 = vec3(0.90, 0.28, 0.02);
    w1 = vec3(1.0, 0.58, 0.08);
  } else if (tier >= 0.50 && tier < 0.75) {
    w0 = vec3(0.88, 0.64, 0.02);
    w1 = vec3(1.0, 0.88, 0.16);
  } else if (tier >= 0.75) {
    w0 = vec3(0.78, 0.08, 0.42);
    w1 = vec3(0.98, 0.34, 0.62);
  }
  vec3 col = mix(w0, w1, vWingT) * mix(0.45, 1.0, smoothstep(0.0, 0.28, vWingT));
  if (fract(vSeed * 7.3 + vWingT * 3.1) > 0.80 && vWingT > 0.4) {
    col *= 0.25;
  }
  fragColor = vec4(toSrgbSat(col * 0.92, 1.05, 1.75), 1.0);
}
`;

function compileProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string,
): WebGLProgram | null {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!vs || !fs) return null;
  gl.shaderSource(vs, vsSource);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.shaderSource(fs, fsSource);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

export function createWebGl2TreeQrRenderer(
  canvas: HTMLCanvasElement,
  initialScene: TreeQrScene,
  initialPalette: TreeQrPalette,
): TreeQrRenderer | null {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      depth: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });
  } catch {
    return null;
  }
  if (!gl) return null;

  const blockProg = compileProgram(gl, BLOCK_VS, BLOCK_FS);
  const grassProg = compileProgram(gl, GRASS_VS, GRASS_FS);
  const branchProg = compileProgram(gl, BRANCH_VS, BRANCH_FS);
  const flowerProg = compileProgram(gl, FLOWER_VS, FLOWER_FS);
  const fallingProg = compileProgram(gl, FALLING_VS, FALLING_FS);
  const rainProg = compileProgram(gl, RAIN_VS, RAIN_FS);
  const butterflyProg = compileProgram(gl, BUTTERFLY_VS, BUTTERFLY_FS);

  const programs = [
    blockProg,
    grassProg,
    branchProg,
    flowerProg,
    fallingProg,
    rainProg,
    butterflyProg,
  ];
  if (programs.some((p) => !p)) {
    for (const p of programs) {
      if (p) gl.deleteProgram(p);
    }
    return null;
  }

  const cubeVbo = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, cubeVbo);
  gl.bufferData(gl.ARRAY_BUFFER, createUnitCubeInterleaved(), gl.STATIC_DRAW);

  const octVbo = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, octVbo);
  gl.bufferData(gl.ARRAY_BUFFER, createOctPrismUv(), gl.STATIC_DRAW);

  const flowerMeshVbo = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, flowerMeshVbo);
  gl.bufferData(gl.ARRAY_BUFFER, createFlowerMeshTable(), gl.STATIC_DRAW);

  const bladeVbo = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, bladeVbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 1, 2]), gl.STATIC_DRAW);

  const rainQuadVbo = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, rainQuadVbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 0, 1, 0, -1, 1, -1, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);

  const butterflyVertVbo = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, butterflyVertVbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 1, 2, 3, 4, 5]), gl.STATIC_DRAW);

  const blockInstVbo = gl.createBuffer()!;
  const grassInstVbo = gl.createBuffer()!;
  const branchInstVbo = gl.createBuffer()!;
  const flowerInstVbo = gl.createBuffer()!;
  const fallingInstVbo = gl.createBuffer()!;
  const rainInstVbo = gl.createBuffer()!;
  const butterflyInstVbo = gl.createBuffer()!;

  // Block VAO
  const blockVao = gl.createVertexArray()!;
  gl.bindVertexArray(blockVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, cubeVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  gl.bindBuffer(gl.ARRAY_BUFFER, blockInstVbo);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 16, 0);
  gl.vertexAttribDivisor(2, 1);

  // Grass VAO
  const grassVao = gl.createVertexArray()!;
  gl.bindVertexArray(grassVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, bladeVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 4, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, grassInstVbo);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 16, 0);
  gl.vertexAttribDivisor(1, 1);

  // Branch VAO (12 floats = 48 bytes stride)
  const branchVao = gl.createVertexArray()!;
  gl.bindVertexArray(branchVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, octVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, branchInstVbo);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 48, 0);
  gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 48, 16);
  gl.vertexAttribDivisor(2, 1);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 48, 32);
  gl.vertexAttribDivisor(3, 1);

  // Flower VAO
  const flowerVao = gl.createVertexArray()!;
  gl.bindVertexArray(flowerVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, flowerMeshVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, flowerInstVbo);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 16, 0);
  gl.vertexAttribDivisor(1, 1);

  // Falling Petal VAO
  const fallingVao = gl.createVertexArray()!;
  gl.bindVertexArray(fallingVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, flowerMeshVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, fallingInstVbo);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 16, 0);
  gl.vertexAttribDivisor(1, 1);

  // Rain VAO
  const rainVao = gl.createVertexArray()!;
  gl.bindVertexArray(rainVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, rainQuadVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, rainInstVbo);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 16, 0);
  gl.vertexAttribDivisor(1, 1);

  // Butterfly VAO
  const butterflyVao = gl.createVertexArray()!;
  gl.bindVertexArray(butterflyVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, butterflyVertVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 4, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, butterflyInstVbo);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 16, 0);
  gl.vertexAttribDivisor(1, 1);

  gl.bindVertexArray(null);

  const getLocs = (p: WebGLProgram) => ({
    params: gl!.getUniformLocation(p, "uParams"),
    motion: gl!.getUniformLocation(p, "uMotion"),
    env: gl!.getUniformLocation(p, "uEnv"),
    customTint: gl!.getUniformLocation(p, "uCustomTint"),
    flatDarkCanopy: gl!.getUniformLocation(p, "uFlatDarkCanopy"),
    flatDarkGrass: gl!.getUniformLocation(p, "uFlatDarkGrass"),
    flatLightStone: gl!.getUniformLocation(p, "uFlatLightStone"),
  });

  const blockLocs = getLocs(blockProg!);
  const grassLocs = getLocs(grassProg!);
  const branchLocs = getLocs(branchProg!);
  const flowerLocs = getLocs(flowerProg!);
  const fallingLocs = getLocs(fallingProg!);
  const rainLocs = getLocs(rainProg!);
  const butterflyLocs = getLocs(butterflyProg!);

  let width = Math.max(1, canvas.width || 480);
  let height = Math.max(1, canvas.height || 480);
  let scene = initialScene;
  let palette = initialPalette;
  let disposed = false;

  const upload = (nextScene: TreeQrScene, nextPalette: TreeQrPalette) => {
    scene = nextScene;
    palette = nextPalette;
    gl!.bindBuffer(gl!.ARRAY_BUFFER, blockInstVbo);
    gl!.bufferData(gl!.ARRAY_BUFFER, scene.blocks, gl!.STATIC_DRAW);
    gl!.bindBuffer(gl!.ARRAY_BUFFER, grassInstVbo);
    gl!.bufferData(gl!.ARRAY_BUFFER, scene.grass, gl!.STATIC_DRAW);
    gl!.bindBuffer(gl!.ARRAY_BUFFER, branchInstVbo);
    gl!.bufferData(gl!.ARRAY_BUFFER, scene.branches, gl!.STATIC_DRAW);
    gl!.bindBuffer(gl!.ARRAY_BUFFER, flowerInstVbo);
    gl!.bufferData(gl!.ARRAY_BUFFER, scene.flowers, gl!.STATIC_DRAW);
    gl!.bindBuffer(gl!.ARRAY_BUFFER, fallingInstVbo);
    gl!.bufferData(gl!.ARRAY_BUFFER, scene.fallingPetals, gl!.STATIC_DRAW);
    gl!.bindBuffer(gl!.ARRAY_BUFFER, rainInstVbo);
    gl!.bufferData(gl!.ARRAY_BUFFER, scene.rain, gl!.STATIC_DRAW);
    gl!.bindBuffer(gl!.ARRAY_BUFFER, butterflyInstVbo);
    gl!.bufferData(gl!.ARRAY_BUFFER, scene.butterflies, gl!.STATIC_DRAW);
  };

  upload(initialScene, initialPalette);

  return {
    backend: "webgl2",
    resize(cssWidth: number, cssHeight: number, dpr: number) {
      if (disposed) return;
      const nextW = Math.max(1, Math.floor(cssWidth * dpr));
      const nextH = Math.max(1, Math.floor(cssHeight * dpr));
      if (nextW === width && nextH === height) return;
      width = nextW;
      height = nextH;
      canvas.width = width;
      canvas.height = height;
    },
    updateScene(nextScene: TreeQrScene, nextPalette: TreeQrPalette) {
      if (disposed) return;
      upload(nextScene, nextPalette);
    },
    render(
      timeSec: number,
      progress: number,
      burstTime = -10,
      cameraBobX = 0,
      cameraBobY = 0,
    ) {
      if (disposed) return;
      const aspect = width / Math.max(1, height);
      gl!.viewport(0, 0, width, height);
      gl!.enable(gl!.DEPTH_TEST);
      gl!.depthFunc(gl!.LESS);
      gl!.depthMask(true);
      gl!.disable(gl!.BLEND);
      gl!.clearColor(0, 0, 0, 0);
      gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);

      const bindShared = (locs: ReturnType<typeof getLocs>) => {
        if (locs.params) gl!.uniform4f(locs.params, aspect, timeSec, progress, scene.gridSize);
        if (locs.motion) gl!.uniform4f(locs.motion, cameraBobX, cameraBobY, burstTime, palette.seasonIndex);
        if (locs.env) gl!.uniform4f(locs.env, palette.rainMode, scene.trunkSeed, 0, 0);
        if (locs.customTint) {
          gl!.uniform4f(
            locs.customTint,
            palette.customTint[0],
            palette.customTint[1],
            palette.customTint[2],
            palette.customTint[3],
          );
        }
      };

      gl!.useProgram(blockProg);
      bindShared(blockLocs);
      gl!.uniform3fv(blockLocs.flatDarkCanopy, palette.flatDarkCanopy);
      gl!.uniform3fv(blockLocs.flatDarkGrass, palette.flatDarkGrass);
      gl!.uniform3fv(blockLocs.flatLightStone, palette.flatLightStone);
      gl!.bindVertexArray(blockVao);
      gl!.drawArraysInstanced(gl!.TRIANGLES, 0, 36, scene.blockCount);

      if (progress < 0.68) {
        if (scene.grassCount > 0) {
          gl!.useProgram(grassProg);
          bindShared(grassLocs);
          gl!.bindVertexArray(grassVao);
          gl!.drawArraysInstanced(gl!.TRIANGLES, 0, 3, scene.grassCount);
        }
        if (scene.branchCount > 0) {
          gl!.useProgram(branchProg);
          bindShared(branchLocs);
          gl!.bindVertexArray(branchVao);
          gl!.drawArraysInstanced(gl!.TRIANGLES, 0, 48, scene.branchCount);
        }
        if (scene.flowerCount > 0) {
          gl!.useProgram(flowerProg);
          bindShared(flowerLocs);
          gl!.bindVertexArray(flowerVao);
          gl!.drawArraysInstanced(gl!.TRIANGLES, 0, 108, scene.flowerCount);
        }
        if (scene.fallingPetalCount > 0 && palette.seasonIndex !== 1) {
          gl!.useProgram(fallingProg);
          bindShared(fallingLocs);
          gl!.bindVertexArray(fallingVao);
          gl!.drawArraysInstanced(gl!.TRIANGLES, 0, 108, scene.fallingPetalCount);
        }
        if (scene.butterflyCount > 0 && palette.seasonIndex === 1) {
          gl!.useProgram(butterflyProg);
          bindShared(butterflyLocs);
          gl!.bindVertexArray(butterflyVao);
          gl!.drawArraysInstanced(gl!.TRIANGLES, 0, 6, scene.butterflyCount);
        }
        if (scene.rainCount > 0 && palette.rainMode > 0.01) {
          gl!.enable(gl!.BLEND);
          gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA);
          gl!.depthMask(false);
          gl!.useProgram(rainProg);
          bindShared(rainLocs);
          gl!.bindVertexArray(rainVao);
          gl!.drawArraysInstanced(gl!.TRIANGLES, 0, 6, scene.rainCount);
          gl!.depthMask(true);
          gl!.disable(gl!.BLEND);
        }
      }
      gl!.bindVertexArray(null);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      gl!.deleteVertexArray(blockVao);
      gl!.deleteVertexArray(grassVao);
      gl!.deleteVertexArray(branchVao);
      gl!.deleteVertexArray(flowerVao);
      gl!.deleteVertexArray(fallingVao);
      gl!.deleteVertexArray(rainVao);
      gl!.deleteVertexArray(butterflyVao);
      gl!.deleteBuffer(cubeVbo);
      gl!.deleteBuffer(octVbo);
      gl!.deleteBuffer(flowerMeshVbo);
      gl!.deleteBuffer(bladeVbo);
      gl!.deleteBuffer(rainQuadVbo);
      gl!.deleteBuffer(butterflyVertVbo);
      gl!.deleteBuffer(blockInstVbo);
      gl!.deleteBuffer(grassInstVbo);
      gl!.deleteBuffer(branchInstVbo);
      gl!.deleteBuffer(flowerInstVbo);
      gl!.deleteBuffer(fallingInstVbo);
      gl!.deleteBuffer(rainInstVbo);
      gl!.deleteBuffer(butterflyInstVbo);
      gl!.deleteProgram(blockProg);
      gl!.deleteProgram(grassProg);
      gl!.deleteProgram(branchProg);
      gl!.deleteProgram(flowerProg);
      gl!.deleteProgram(fallingProg);
      gl!.deleteProgram(rainProg);
      gl!.deleteProgram(butterflyProg);
    },
  };
}
