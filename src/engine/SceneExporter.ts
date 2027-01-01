import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

export interface AtlasFrameInput {
  label: string;
  dataUrl: string;
}

export interface AtlasFrameRect {
  index: number;
  col: number;
  row: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AtlasLayout {
  cols: number;
  rows: number;
  width: number;
  height: number;
  tileSize: number;
  slots: AtlasFrameRect[];
}

export interface PackedAtlasFrame {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PackedGridAtlasResult {
  atlasDataUrl: string;
  cols: number;
  rows: number;
  width: number;
  height: number;
  frames: PackedAtlasFrame[];
}

export interface AtlasMetadataFrame {
  filename: string;
  label: string;
  deg?: number;
  vfxFrame?: number;
  frame: { x: number; y: number; w: number; h: number };
  rotated: false;
  trimmed: false;
  spriteSourceSize: { x: 0; y: 0; w: number; h: number };
  sourceSize: { w: number; h: number };
  pivot: { x: number; y: number };
}

export interface AtlasMetadata {
  meta: {
    app: 'sxz-simple-builder';
    version: '1.0';
    type: 'four_angles' | 'vfx_spritesheet' | 'ortho_turnaround';
    image: string;
    format: 'RGBA8888';
    size: { w: number; h: number };
    tileSize: number;
    grid: { cols: number; rows: number };
    scale: '1';
    fps?: number;
    frameCount?: number;
    loopFrames?: number;
    angles?: number[];
  };
  frames: AtlasMetadataFrame[];
}

const STANDARD_GLTF_ATTRIBUTES = new Set([
  'position',
  'normal',
  'uv',
  'uv1',
  'uv2',
  'color',
  'tangent',
]);

function isExcludedExportObject(obj: THREE.Object3D): boolean {
  if (!obj.visible) return true;
  if (obj.userData?.isShadowCatcher === true) return true;
  if (obj.userData?.isHelper === true) return true;
  if (obj.userData?.isGizmo === true) return true;
  if (obj.name === 'groundShadowCatcher') return true;

  if (
    obj instanceof THREE.GridHelper ||
    obj instanceof THREE.PolarGridHelper ||
    obj instanceof THREE.BoxHelper ||
    obj instanceof THREE.Box3Helper ||
    obj instanceof THREE.AxesHelper ||
    obj instanceof THREE.SkeletonHelper ||
    obj instanceof THREE.CameraHelper ||
    obj instanceof THREE.DirectionalLightHelper ||
    obj instanceof THREE.PointLightHelper ||
    obj instanceof THREE.SpotLightHelper ||
    obj instanceof THREE.HemisphereLightHelper ||
    obj instanceof THREE.Line ||
    obj instanceof THREE.LineSegments ||
    obj instanceof THREE.LineLoop ||
    obj instanceof THREE.Sprite ||
    obj instanceof THREE.Points ||
    obj instanceof THREE.Light ||
    obj instanceof THREE.Camera
  ) {
    return true;
  }

  return false;
}

function isShadowCatcherMaterial(mat: THREE.Material | THREE.Material[]): boolean {
  if (Array.isArray(mat)) {
    return mat.length > 0 && mat.every((m) => m instanceof THREE.ShadowMaterial);
  }
  return mat instanceof THREE.ShadowMaterial;
}

function clampUnit(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

function isDrawableTextureForBrowserExport(tex: THREE.Texture | null | undefined): tex is THREE.Texture {
  if (!tex || typeof document === 'undefined') return false;
  const img = tex.image as
    | { width?: number; height?: number; complete?: boolean; data?: ArrayBufferView }
    | null
    | undefined;
  if (!img) return false;
  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) {
    return img.complete && img.naturalWidth > 0 && img.naturalHeight > 0;
  }
  if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
    return img.width > 0 && img.height > 0;
  }
  if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) {
    return img.width > 0 && img.height > 0;
  }
  if (typeof OffscreenCanvas !== 'undefined' && img instanceof OffscreenCanvas) {
    return img.width > 0 && img.height > 0;
  }
  if (
    typeof img.width === 'number' &&
    typeof img.height === 'number' &&
    img.width > 0 &&
    img.height > 0 &&
    img.data !== undefined
  ) {
    return true;
  }
  return false;
}

function createCleanStandardMaterial(
  src: THREE.Material | undefined,
  forceVertexColors: boolean,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xcccccc),
    roughness: 0.78,
    metalness: 0.0,
  });

  if (!src) {
    mat.vertexColors = forceVertexColors;
    return mat;
  }

  mat.name = src.name || '';
  mat.side = src.side;
  mat.opacity = clampUnit(src.opacity, 1);
  mat.transparent = Boolean(src.transparent) || mat.opacity < 0.999;
  mat.alphaTest =
    typeof src.alphaTest === 'number' && Number.isFinite(src.alphaTest)
      ? Math.max(0, Math.min(1, src.alphaTest))
      : 0;
  mat.vertexColors = Boolean(src.vertexColors) || forceVertexColors;

  const anySrc = src as THREE.Material & {
    color?: THREE.Color;
    roughness?: number;
    metalness?: number;
    emissive?: THREE.Color;
    emissiveIntensity?: number;
    map?: THREE.Texture | null;
    normalMap?: THREE.Texture | null;
    roughnessMap?: THREE.Texture | null;
    uniforms?: Record<string, { value?: unknown }>;
  };

  if (anySrc.color instanceof THREE.Color) {
    mat.color.copy(anySrc.color);
  } else if (anySrc.uniforms) {
    const candidate =
      anySrc.uniforms.uColor?.value ??
      anySrc.uniforms.uShallowColor?.value ??
      anySrc.uniforms.color?.value;
    if (candidate instanceof THREE.Color) {
      mat.color.copy(candidate);
    } else if (typeof candidate === 'string' || typeof candidate === 'number') {
      mat.color.set(candidate);
    }
  }

  if (typeof anySrc.roughness === 'number' && Number.isFinite(anySrc.roughness)) {
    mat.roughness = clampUnit(anySrc.roughness, 0.78);
  } else if (src instanceof THREE.MeshBasicMaterial) {
    mat.roughness = 0.9;
  }

  if (typeof anySrc.metalness === 'number' && Number.isFinite(anySrc.metalness)) {
    mat.metalness = clampUnit(anySrc.metalness, 0.0);
  }

  if (anySrc.emissive instanceof THREE.Color) {
    mat.emissive.copy(anySrc.emissive);
    if (
      typeof anySrc.emissiveIntensity === 'number' &&
      Number.isFinite(anySrc.emissiveIntensity)
    ) {
      mat.emissiveIntensity = Math.max(0, anySrc.emissiveIntensity);
    }
  }

  // Only attach safe, ready textures in browser contexts (GLTFExporter uses canvas to serialize textures)
  if (isDrawableTextureForBrowserExport(anySrc.map)) {
    mat.map = anySrc.map;
  }
  if (isDrawableTextureForBrowserExport(anySrc.normalMap)) {
    mat.normalMap = anySrc.normalMap;
  }
  if (isDrawableTextureForBrowserExport(anySrc.roughnessMap)) {
    mat.roughnessMap = anySrc.roughnessMap;
  }

  return mat;
}

function sanitizeGeometryForGltf(
  geo: THREE.BufferGeometry,
  bakedMatrix: THREE.Matrix4,
): THREE.BufferGeometry | null {
  const posAttr = geo.getAttribute('position');
  if (!posAttr || posAttr.count === 0) return null;

  const cloned = geo.clone();

  // Strip non-standard custom attributes that could confuse glTF exporters/importers
  for (const attrName of Object.keys(cloned.attributes)) {
    if (!STANDARD_GLTF_ATTRIBUTES.has(attrName)) {
      cloned.deleteAttribute(attrName);
    }
  }
  cloned.morphAttributes = {};

  cloned.applyMatrix4(bakedMatrix);

  // Reverse winding if negative-scale reflection inverted triangle orientation
  if (bakedMatrix.determinant() < 0) {
    const idx = cloned.getIndex();
    if (idx) {
      const arr = idx.array as Uint16Array | Uint32Array;
      for (let i = 0; i + 2 < arr.length; i += 3) {
        const tmp = arr[i + 1];
        arr[i + 1] = arr[i + 2];
        arr[i + 2] = tmp;
      }
      idx.needsUpdate = true;
    } else {
      const count = cloned.getAttribute('position').count;
      for (const attrName of Object.keys(cloned.attributes)) {
        const attr = cloned.getAttribute(attrName);
        const itemSize = attr.itemSize;
        for (let i = 0; i + 2 < count; i += 3) {
          for (let k = 0; k < itemSize; k++) {
            const b = attr.array[(i + 1) * itemSize + k];
            attr.array[(i + 1) * itemSize + k] = attr.array[(i + 2) * itemSize + k];
            attr.array[(i + 2) * itemSize + k] = b;
          }
        }
        attr.needsUpdate = true;
      }
    }
  }

  // Ensure finite positions and valid normals
  const outPos = cloned.getAttribute('position');
  for (let i = 0; i < outPos.array.length; i++) {
    if (!Number.isFinite(outPos.array[i])) {
      (outPos.array as Float32Array)[i] = 0;
    }
  }

  if (!cloned.getAttribute('normal')) {
    cloned.computeVertexNormals();
  } else {
    const norm = cloned.getAttribute('normal');
    for (let i = 0; i < norm.array.length; i++) {
      if (!Number.isFinite(norm.array[i])) {
        (norm.array as Float32Array)[i] = 0;
      }
    }
  }

  const colorAttr = cloned.getAttribute('color');
  if (colorAttr) {
    for (let i = 0; i < colorAttr.array.length; i++) {
      const v = colorAttr.array[i];
      if (!Number.isFinite(v)) {
        (colorAttr.array as Float32Array)[i] = 1;
      }
    }
  }

  return cloned;
}

function bakeInstancedMeshGeometry(
  inst: THREE.InstancedMesh,
  parentMatrix: THREE.Matrix4,
): { geometry: THREE.BufferGeometry; hasVertexColors: boolean } | null {
  const srcGeo = inst.geometry;
  const srcPos = srcGeo?.getAttribute('position');
  if (!srcGeo || !srcPos || srcPos.count === 0 || inst.count <= 0) return null;

  // Convert to non-indexed once for straightforward per-instance merging
  const baseGeo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  try {
    const basePos = baseGeo.getAttribute('position');
    if (!basePos || basePos.count === 0) return null;
    if (!baseGeo.getAttribute('normal')) {
      baseGeo.computeVertexNormals();
    }
    const baseNorm = baseGeo.getAttribute('normal');
    const baseUv = baseGeo.getAttribute('uv');
    const baseColor = baseGeo.getAttribute('color');
    const hasInstanceColor = Boolean(inst.instanceColor);
    const hasColor = Boolean(baseColor) || hasInstanceColor;

    const vertsPerInst = basePos.count;
    const totalVerts = vertsPerInst * inst.count;

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = baseUv ? new Float32Array(totalVerts * 2) : null;
    const colors = hasColor ? new Float32Array(totalVerts * 3) : null;

    const instMatrix = new THREE.Matrix4();
    const combinedMatrix = new THREE.Matrix4();
    const normalMatrix = new THREE.Matrix3();
    const vPos = new THREE.Vector3();
    const vNorm = new THREE.Vector3();
    const instCol = new THREE.Color(1, 1, 1);

    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, instMatrix);
      combinedMatrix.multiplyMatrices(parentMatrix, instMatrix);
      normalMatrix.getNormalMatrix(combinedMatrix);

      if (hasInstanceColor) {
        inst.getColorAt(i, instCol);
      } else {
        instCol.setRGB(1, 1, 1);
      }

      const flipWinding = combinedMatrix.determinant() < 0;
      const baseOffset = i * vertsPerInst;

      for (let v = 0; v < vertsPerInst; v++) {
        // Flip triangle winding cleanly if instance matrix has negative determinant
        let srcV = v;
        if (flipWinding) {
          const triRem = v % 3;
          if (triRem === 1) srcV = v + 1;
          else if (triRem === 2) srcV = v - 1;
        }

        const dstIdx = baseOffset + v;
        vPos.fromBufferAttribute(basePos, srcV).applyMatrix4(combinedMatrix);
        positions[dstIdx * 3] = Number.isFinite(vPos.x) ? vPos.x : 0;
        positions[dstIdx * 3 + 1] = Number.isFinite(vPos.y) ? vPos.y : 0;
        positions[dstIdx * 3 + 2] = Number.isFinite(vPos.z) ? vPos.z : 0;

        vNorm.fromBufferAttribute(baseNorm, srcV).applyMatrix3(normalMatrix);
        if (vNorm.lengthSq() > 1e-10) {
          vNorm.normalize();
        } else {
          vNorm.set(0, 1, 0);
        }
        normals[dstIdx * 3] = vNorm.x;
        normals[dstIdx * 3 + 1] = vNorm.y;
        normals[dstIdx * 3 + 2] = vNorm.z;

        if (uvs && baseUv) {
          uvs[dstIdx * 2] = baseUv.getX(srcV);
          uvs[dstIdx * 2 + 1] = baseUv.getY(srcV);
        }

        if (colors) {
          const cr = baseColor ? baseColor.getX(srcV) : 1;
          const cg = baseColor ? baseColor.getY(srcV) : 1;
          const cb = baseColor ? baseColor.getZ(srcV) : 1;
          colors[dstIdx * 3] = Number.isFinite(cr) ? cr * instCol.r : instCol.r;
          colors[dstIdx * 3 + 1] = Number.isFinite(cg) ? cg * instCol.g : instCol.g;
          colors[dstIdx * 3 + 2] = Number.isFinite(cb) ? cb * instCol.b : instCol.b;
        }
      }
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    if (uvs) {
      merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }
    if (colors) {
      merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    return { geometry: merged, hasVertexColors: hasColor };
  } finally {
    baseGeo.dispose();
  }
}

/**
 * Minimal FileReader polyfill used ONLY in headless Node/Vitest environments
 * where `THREE.GLTFExporter` expects `FileReader` to convert `Blob` -> `ArrayBuffer`.
 */
function createNodeFileReaderShim(): typeof FileReader {
  class NodeBlobFileReader {
    public result: ArrayBuffer | string | null = null;
    public onloadend: (() => void) | null = null;
    public onerror: ((err: unknown) => void) | null = null;

    public readAsArrayBuffer(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          this.onloadend?.();
        })
        .catch((err) => {
          this.onerror?.(err);
        });
    }

    public readAsDataURL(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          const b64 = arrayBufferToBase64(buf);
          const mime = blob.type || 'application/octet-stream';
          this.result = `data:${mime};base64,${b64}`;
          this.onloadend?.();
        })
        .catch((err) => {
          this.onerror?.(err);
        });
    }
  }
  return NodeBlobFileReader as unknown as typeof FileReader;
}

/**
 * Converts an ArrayBuffer to a standard Base64 string (works in both Browser & Node).
 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Exports a Three.js Object3D hierarchy (e.g., active buildingRoot) into a clean
 * binary glTF 2.0 (.glb) ArrayBuffer.
 *
 * - Skips hidden objects (including entire hidden subtrees), non-geometry helpers,
 *   gizmos, sprites, point clouds, and shadow catcher meshes.
 * - Bakes group hierarchy transforms cleanly into geometry.
 * - Preserves vertex colors (Hand-Paint AO / foliage) and standard PBR properties.
 * - Disposes all temporary cloned geometries and materials in `finally`.
 */
export async function exportObject3DToGlb(root: THREE.Object3D): Promise<ArrayBuffer> {
  root.updateWorldMatrix(true, true);

  const invParent = root.parent
    ? root.parent.matrixWorld.clone().invert()
    : null;
  const relMatrix = new THREE.Matrix4();

  const exportGroup = new THREE.Group();
  exportGroup.name = root.name || 'building_export';

  const tempGeometries: THREE.BufferGeometry[] = [];
  const tempMaterials: THREE.Material[] = [];
  let meshCounter = 0;

  const visit = (node: THREE.Object3D): void => {
    if (isExcludedExportObject(node)) return;

    if (node instanceof THREE.InstancedMesh) {
      if (!isShadowCatcherMaterial(node.material)) {
        if (invParent) {
          relMatrix.multiplyMatrices(invParent, node.matrixWorld);
        } else {
          relMatrix.copy(node.matrixWorld);
        }
        const baked = bakeInstancedMeshGeometry(node, relMatrix);
        if (baked) {
          tempGeometries.push(baked.geometry);
          const srcMat = Array.isArray(node.material) ? node.material[0] : node.material;
          const cleanMat = createCleanStandardMaterial(srcMat, baked.hasVertexColors);
          tempMaterials.push(cleanMat);
          const meshName = node.name || `instanced_mesh_${meshCounter++}`;
          baked.geometry.name = meshName;
          const mesh = new THREE.Mesh(baked.geometry, cleanMat);
          mesh.name = meshName;
          exportGroup.add(mesh);
        }
      }
    } else if (node instanceof THREE.Mesh) {
      if (!isShadowCatcherMaterial(node.material)) {
        if (invParent) {
          relMatrix.multiplyMatrices(invParent, node.matrixWorld);
        } else {
          relMatrix.copy(node.matrixWorld);
        }
        const sanitizedGeo = sanitizeGeometryForGltf(node.geometry, relMatrix);
        if (sanitizedGeo) {
          tempGeometries.push(sanitizedGeo);
          const hasVertexColors = Boolean(sanitizedGeo.getAttribute('color'));
          let exportMat: THREE.Material | THREE.Material[];
          if (Array.isArray(node.material)) {
            const mats = node.material.map((m) =>
              createCleanStandardMaterial(m, hasVertexColors && Boolean(m?.vertexColors)),
            );
            tempMaterials.push(...mats);
            exportMat = mats;
          } else {
            const cleanMat = createCleanStandardMaterial(
              node.material,
              hasVertexColors && Boolean(node.material?.vertexColors),
            );
            tempMaterials.push(cleanMat);
            exportMat = cleanMat;
          }
          const meshName = node.name || `mesh_${meshCounter++}`;
          sanitizedGeo.name = meshName;
          const mesh = new THREE.Mesh(sanitizedGeo, exportMat);
          mesh.name = meshName;
          exportGroup.add(mesh);
        }
      }
    }

    for (let i = 0; i < node.children.length; i++) {
      visit(node.children[i]);
    }
  };

  visit(root);
  exportGroup.updateMatrixWorld(true);

  const installedFileReader = typeof globalThis.FileReader === 'undefined';
  if (installedFileReader) {
    (globalThis as unknown as { FileReader: typeof FileReader }).FileReader =
      createNodeFileReaderShim();
  }

  try {
    const exporter = new GLTFExporter();
    const result = await exporter.parseAsync(exportGroup, {
      binary: true,
      onlyVisible: true,
    });

    if (result instanceof ArrayBuffer) {
      return result;
    }
    if (ArrayBuffer.isView(result)) {
      const view = result as ArrayBufferView;
      const copy = new Uint8Array(view.byteLength);
      copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
      return copy.buffer;
    }
    throw new Error('GLTFExporter did not return a binary GLB ArrayBuffer');
  } finally {
    if (installedFileReader) {
      delete (globalThis as unknown as { FileReader?: typeof FileReader }).FileReader;
    }
    for (const geo of tempGeometries) {
      geo.dispose();
    }
    for (const mat of tempMaterials) {
      mat.dispose();
    }
  }
}

/**
 * Pure grid layout calculator for atlases and spritesheets (no DOM dependencies).
 * Picks clean power-of-two / zero-waste grids for common frame counts (4, 8, 12, 16, 24)
 * when `cols` is omitted, or honors an explicit column count.
 */
export function computeAtlasLayout(
  count: number,
  tileSize: number,
  cols?: number,
): AtlasLayout {
  const safeCount = Math.max(0, Math.floor(count));
  const safeTile = Math.max(1, Math.floor(tileSize));

  if (safeCount === 0) {
    return {
      cols: 0,
      rows: 0,
      width: 0,
      height: 0,
      tileSize: safeTile,
      slots: [],
    };
  }

  let resolvedCols: number;
  if (typeof cols === 'number' && Number.isFinite(cols) && cols >= 1) {
    resolvedCols = Math.max(1, Math.floor(cols));
  } else if (safeCount === 4) {
    resolvedCols = 2;
  } else if (safeCount === 8) {
    resolvedCols = 4;
  } else if (safeCount === 12) {
    resolvedCols = 4;
  } else if (safeCount === 16) {
    resolvedCols = 4;
  } else if (safeCount === 24) {
    resolvedCols = 6;
  } else {
    resolvedCols = Math.ceil(Math.sqrt(safeCount));
  }

  const rows = Math.ceil(safeCount / resolvedCols);
  const width = resolvedCols * safeTile;
  const height = rows * safeTile;

  const slots: AtlasFrameRect[] = [];
  for (let i = 0; i < safeCount; i++) {
    const col = i % resolvedCols;
    const row = Math.floor(i / resolvedCols);
    slots.push({
      index: i,
      col,
      row,
      x: col * safeTile,
      y: row * safeTile,
      w: safeTile,
      h: safeTile,
    });
  }

  return {
    cols: resolvedCols,
    rows,
    width,
    height,
    tileSize: safeTile,
    slots,
  };
}

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load captured PNG frame for atlas packing'));
    img.src = dataUrl;
  });
}

/**
 * Packs captured PNG dataUrls onto a single transparent HTMLCanvasElement grid.
 */
export async function packGridAtlas(
  frames: AtlasFrameInput[],
  tileSize: number,
  cols?: number,
): Promise<PackedGridAtlasResult> {
  if (frames.length === 0) {
    throw new Error('Cannot pack an empty frame list into an atlas');
  }
  const layout = computeAtlasLayout(frames.length, tileSize, cols);

  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D canvas context for atlas packing');
  }

  ctx.clearRect(0, 0, layout.width, layout.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const images = await Promise.all(frames.map((f) => loadImageFromDataUrl(f.dataUrl)));
  const packedFrames: PackedAtlasFrame[] = [];

  for (let i = 0; i < frames.length; i++) {
    const slot = layout.slots[i];
    ctx.drawImage(images[i], slot.x, slot.y, slot.w, slot.h);
    packedFrames.push({
      label: frames[i].label,
      x: slot.x,
      y: slot.y,
      w: slot.w,
      h: slot.h,
    });
  }

  return {
    atlasDataUrl: canvas.toDataURL('image/png'),
    cols: layout.cols,
    rows: layout.rows,
    width: layout.width,
    height: layout.height,
    frames: packedFrames,
  };
}

export interface FourAngleMetadataInput {
  image: string;
  tileSize: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  frames: Array<{
    label: string;
    deg: number;
    x: number;
    y: number;
    w: number;
    h: number;
  }>;
}

/**
 * Builds standard TexturePacker / Unity / Godot compatible JSON metadata for a 4-angle atlas.
 */
export function buildFourAngleMetadata(input: FourAngleMetadataInput): AtlasMetadata {
  return {
    meta: {
      app: 'sxz-simple-builder',
      version: '1.0',
      type: 'four_angles',
      image: input.image,
      format: 'RGBA8888',
      size: { w: input.width, h: input.height },
      tileSize: input.tileSize,
      grid: { cols: input.cols, rows: input.rows },
      scale: '1',
      angles: input.frames.map((f) => f.deg),
    },
    frames: input.frames.map((f) => ({
      filename: `${f.label}_${f.deg}.png`,
      label: f.label,
      deg: f.deg,
      frame: { x: f.x, y: f.y, w: f.w, h: f.h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: f.w, h: f.h },
      sourceSize: { w: f.w, h: f.h },
      pivot: { x: 0.5, y: 0.5 },
    })),
  };
}

export interface SpritesheetMetadataInput {
  image: string;
  tileSize: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  fps: number;
  loopFrames?: number;
  frames: Array<{
    label: string;
    vfxFrame: number;
    x: number;
    y: number;
    w: number;
    h: number;
  }>;
}

/**
 * Builds standard TexturePacker / Unity / Godot compatible JSON metadata for a VFX spritesheet.
 */
export interface OrthoViewsMetadataInput {
  image: string;
  tileSize: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  frames: Array<{
    view: 'front' | 'rear' | 'left' | 'right' | 'top';
    label: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }>;
}

/**
 * Builds standard JSON metadata for a 5-view strict orthographic turnaround atlas
 * (front, rear, left, right, top — zero isometric tilt).
 */
export function buildOrthoViewsMetadata(input: OrthoViewsMetadataInput): AtlasMetadata {
  return {
    meta: {
      app: 'sxz-simple-builder',
      version: '1.0',
      type: 'ortho_turnaround',
      image: input.image,
      format: 'RGBA8888',
      size: { w: input.width, h: input.height },
      tileSize: input.tileSize,
      grid: { cols: input.cols, rows: input.rows },
      scale: '1',
    },
    frames: input.frames.map((f) => ({
      filename: `${f.view}.png`,
      label: f.label,
      frame: { x: f.x, y: f.y, w: f.w, h: f.h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: f.w, h: f.h },
      sourceSize: { w: f.w, h: f.h },
      pivot: { x: 0.5, y: 0.5 },
    })),
  };
}

/**
 * Builds standard TexturePacker / Unity / Godot compatible JSON metadata for a VFX spritesheet.
 */
export function buildSpritesheetMetadata(input: SpritesheetMetadataInput): AtlasMetadata {
  return {
    meta: {
      app: 'sxz-simple-builder',
      version: '1.0',
      type: 'vfx_spritesheet',
      image: input.image,
      format: 'RGBA8888',
      size: { w: input.width, h: input.height },
      tileSize: input.tileSize,
      grid: { cols: input.cols, rows: input.rows },
      scale: '1',
      fps: input.fps,
      frameCount: input.frames.length,
      loopFrames: input.loopFrames ?? 48,
    },
    frames: input.frames.map((f) => ({
      filename: `${f.label}.png`,
      label: f.label,
      vfxFrame: f.vfxFrame,
      frame: { x: f.x, y: f.y, w: f.w, h: f.h },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: f.w, h: f.h },
      sourceSize: { w: f.w, h: f.h },
      pivot: { x: 0.5, y: 0.5 },
    })),
  };
}
