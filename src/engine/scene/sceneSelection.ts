import * as THREE from 'three';
import type { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import {
  DEFAULT_DEFORM,
  type BackdropMode,
  type BlueprintElement,
  type DeformConfig,
  type Vec3,
} from '../../types/blueprint';
import { vectorToSunAngles, type LightingRig } from '../LightingRig';
import type { CameraRig } from '../CameraRig';
import type { StylizedMaterialLibrary } from '../StylizedMaterials';
import {
  BUILDING_DEFORM_GLSL_HELPERS,
  expandBoxWithBuildingDeform,
  invertDeformPoint,
  isMeshGpuBuildingDeformed,
  normalizeDeformConfig,
  type DeformBounds,
} from '../geometry';
import type { GroupContainerEntry } from './sceneCache';
import {
  getMeshLocalBoundingBox,
  pickHoveredElementTwoPhase,
  resolveElementIdFromObject,
  round4,
  type ElementHoverBoundsEntry,
  type TransformMode,
} from './sceneHelpers';
import { getHoverAccentColors } from './sceneLightingSync';

export function createHoverOverlayMaterial(
  materialLibrary: StylizedMaterialLibrary,
): THREE.ShaderMaterial {
  const deformGlobals = materialLibrary.getBuildingDeformGlobals();
  return new THREE.ShaderMaterial({
    uniforms: {
      uRimColor: { value: new THREE.Color('#f59e0b') },
      uFillColor: { value: new THREE.Color('#fbbf24') },
      uOpacity: { value: 0.72 },
      uBuildingRotCS: materialLibrary.getBuildingRotCSUniform(),
      uDeformEnabled: deformGlobals.enabled,
      uDeformBoundsMin: deformGlobals.boundsMin,
      uDeformBoundsMax: deformGlobals.boundsMax,
      uDeformParamsA: deformGlobals.paramsA,
      uDeformParamsB: deformGlobals.paramsB,
      uDeformParamsC: deformGlobals.paramsC,
    },
    vertexShader: /* glsl */ `
      uniform vec2 uBuildingRotCS;
      ${BUILDING_DEFORM_GLSL_HELPERS}
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 localPos = vec4(position, 1.0);
        vec3 localNorm = normal;
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          mat3 hovIm = mat3( instanceMatrix );
          localNorm /= max( vec3( dot( hovIm[ 0 ], hovIm[ 0 ] ), dot( hovIm[ 1 ], hovIm[ 1 ] ), dot( hovIm[ 2 ], hovIm[ 2 ] ) ), vec3( 1e-6 ) );
          localNorm = hovIm * localNorm;
          vec4 mvPos = modelViewMatrix * localPos;
          vNormalView = normalize(normalMatrix * localNorm);
        #else
          vec4 mvPos;
          if ( uDeformEnabled > 0.5 ) {
            vec4 wp = modelMatrix * localPos;
            vec3 bPos = bdWorldToBuilding( wp.xyz );
            vec3 bDef = bdEvaluateDeform( bPos );
            vec3 wNorm = normalize( mat3( modelMatrix ) * localNorm );
            vec3 bDefNorm = bdTransformNormal( bPos, bDef, bdWorldToBuilding( wNorm ) );
            vec3 wDefNorm = normalize( bdBuildingToWorld( bDefNorm ) );
            vNormalView = normalize( mat3( viewMatrix ) * wDefNorm );
            mvPos = viewMatrix * vec4( bdBuildingToWorld( bDef ), 1.0 );
          } else {
            mvPos = modelViewMatrix * localPos;
            vNormalView = normalize(normalMatrix * localNorm);
          }
        #endif
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uRimColor;
      uniform vec3 uFillColor;
      uniform float uOpacity;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float fres = pow(clamp(1.0 - abs(dot(n, v)), 0.0, 1.0), 1.85);
        vec3 col = mix(uFillColor, uRimColor, fres);
        float alpha = clamp((0.18 + fres * 0.68) * uOpacity, 0.0, 0.92);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
  });
}

export function pickElementDeformAwareHelper(params: {
  raycaster: THREE.Raycaster;
  entries: readonly ElementHoverBoundsEntry[];
  buildingRoot: THREE.Group;
  buildingDeformActive: boolean;
  buildingDeformBounds: DeformBounds | null;
  appliedBuildingDeform: DeformConfig | null;
}): string | null {
  const {
    raycaster,
    entries,
    buildingRoot,
    buildingDeformActive,
    buildingDeformBounds,
    appliedBuildingDeform,
  } = params;

  if (!buildingDeformActive || !buildingDeformBounds || !appliedBuildingDeform) {
    return pickHoveredElementTwoPhase(raycaster, entries, resolveElementIdFromObject);
  }

  const bounds = buildingDeformBounds;
  const cfg = normalizeDeformConfig(appliedBuildingDeform, DEFAULT_DEFORM.yStart);
  const ray = raycaster.ray;
  const hitPoint = new THREE.Vector3();

  const candidates: Array<{
    entry: ElementHoverBoundsEntry;
    distSq: number;
    hitPoint: THREE.Vector3;
  }> = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry.object.visible || entry.box.isEmpty()) continue;
    if (ray.intersectBox(entry.box, hitPoint)) {
      candidates.push({
        entry,
        distSq: ray.origin.distanceToSquared(hitPoint),
        hitPoint: hitPoint.clone(),
      });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.distSq - b.distSq);

  buildingRoot.updateWorldMatrix(true, false);
  const invRoot = new THREE.Matrix4().copy(buildingRoot.matrixWorld).invert();
  const rootWorld = buildingRoot.matrixWorld;
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const u1 = new THREE.Vector3();
  const u2 = new THREE.Vector3();
  const invRaycaster = new THREE.Raycaster();
  invRaycaster.near = raycaster.near;
  invRaycaster.far = raycaster.far;

  let bestId: string | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    if (cand.distSq > bestDist * bestDist) break;

    const isScatter =
      cand.entry.object.userData?.elementType === 'foliage_scatter' ||
      cand.entry.object.userData?.elementType === 'ivy_scatter';
    let hits: THREE.Intersection[];
    if (isScatter) {
      hits = raycaster.intersectObject(cand.entry.object, true);
    } else {
      // Un-warp two points along the ray near the deformed hit so Raycaster hits undeformed GPU meshes accurately
      const dCenter = Math.max(0.1, ray.origin.distanceTo(cand.hitPoint));
      const span = Math.max(0.5, cand.entry.box.getSize(p1).length() * 0.5);
      const tNear = Math.max(0.05, dCenter - span);
      const tFar = dCenter + span;

      p1.copy(ray.origin).addScaledVector(ray.direction, tNear).applyMatrix4(invRoot);
      p2.copy(ray.origin).addScaledVector(ray.direction, tFar).applyMatrix4(invRoot);
      invertDeformPoint(p1.x, p1.y, p1.z, bounds, cfg, u1).applyMatrix4(rootWorld);
      invertDeformPoint(p2.x, p2.y, p2.z, bounds, cfg, u2).applyMatrix4(rootWorld);
      const dir = u2.sub(u1);
      if (dir.lengthSq() > 1e-8) {
        dir.normalize();
        invRaycaster.ray.set(u1.addScaledVector(dir, -tNear), dir);
        hits = invRaycaster.intersectObject(cand.entry.object, true);
      } else {
        hits = raycaster.intersectObject(cand.entry.object, true);
      }
    }

    for (let h = 0; h < hits.length; h++) {
      if (hits[h].distance < bestDist) {
        const resolved = resolveElementIdFromObject(hits[h].object);
        if (resolved) {
          bestDist = hits[h].distance;
          bestId = resolved;
        }
      }
    }
  }
  return bestId;
}

export function rebuildElementWorldBoxesHelper(params: {
  buildingRoot: THREE.Group;
  activeElementGroups: Map<string, { cacheKey: string; group: THREE.Group }>;
  elementWorldBoxes: Map<string, THREE.Box3>;
  buildingDeformActive: boolean;
  buildingDeformBounds: DeformBounds | null;
  appliedBuildingDeform: DeformConfig | null;
}): void {
  const {
    buildingRoot,
    activeElementGroups,
    elementWorldBoxes,
    buildingDeformActive,
    buildingDeformBounds,
    appliedBuildingDeform,
  } = params;

  buildingRoot.updateWorldMatrix(true, true);
  elementWorldBoxes.clear();
  const meshBox = new THREE.Box3();
  const useGpuDeform =
    buildingDeformActive &&
    Boolean(buildingDeformBounds) &&
    Boolean(appliedBuildingDeform);
  const invRoot = useGpuDeform
    ? new THREE.Matrix4().copy(buildingRoot.matrixWorld).invert()
    : null;
  const toSpace = useGpuDeform ? new THREE.Matrix4() : null;
  const deformCfg =
    useGpuDeform && appliedBuildingDeform
      ? normalizeDeformConfig(appliedBuildingDeform, DEFAULT_DEFORM.yStart)
      : null;

  for (const [elId, active] of activeElementGroups.entries()) {
    const group = active.group;
    if (!group.visible) continue;
    const box = new THREE.Box3();
    const isScatter =
      group.userData?.elementType === 'foliage_scatter' ||
      group.userData?.elementType === 'ivy_scatter';
    group.traverseVisible((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
      const localBb = getMeshLocalBoundingBox(obj);
      if (!localBb) return;
      if (
        useGpuDeform &&
        !isScatter &&
        !(obj instanceof THREE.InstancedMesh) &&
        !obj.userData?.isVfx &&
        isMeshGpuBuildingDeformed(obj) &&
        invRoot &&
        toSpace &&
        deformCfg &&
        buildingDeformBounds
      ) {
        toSpace.multiplyMatrices(invRoot, obj.matrixWorld);
        expandBoxWithBuildingDeform(
          localBb,
          toSpace,
          buildingRoot.matrixWorld,
          buildingDeformBounds,
          deformCfg,
          box,
        );
      } else {
        meshBox.copy(localBb).applyMatrix4(obj.matrixWorld);
        box.union(meshBox);
      }
    });
    if (!box.isEmpty()) {
      elementWorldBoxes.set(elId, box);
    }
  }
}

export function createSelectionBoxHelper(
  scene: THREE.Scene,
  target: THREE.Object3D,
  color: number = 0x38bdf8,
): THREE.BoxHelper {
  const boxHelper = new THREE.BoxHelper(target, color);
  boxHelper.name = 'selection_box_helper';
  boxHelper.userData.isHelper = true;
  boxHelper.raycast = () => {};
  scene.add(boxHelper);
  return boxHelper;
}

export function hasVisibleMeshDescendant(node: THREE.Object3D): boolean {
  if (!node.visible) return false;
  if (node instanceof THREE.Mesh) return true;
  for (let i = 0; i < node.children.length; i++) {
    if (hasVisibleMeshDescendant(node.children[i])) return true;
  }
  return false;
}

export function buildHoverOverlayGroupHelper(
  hoverObj: THREE.Object3D,
  hoverOverlayMaterial: THREE.ShaderMaterial,
  buildingRoot: THREE.Group,
): THREE.Group | null {
  buildingRoot.updateWorldMatrix(true, true);
  const overlayGroup = new THREE.Group();
  overlayGroup.name = 'hover_rim_overlay';
  overlayGroup.userData.isHelper = true;
  overlayGroup.matrixAutoUpdate = false;

  hoverObj.traverseVisible((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    if (obj instanceof THREE.InstancedMesh) {
      const inst = new THREE.InstancedMesh(
        obj.geometry,
        hoverOverlayMaterial,
        obj.count,
      );
      inst.instanceMatrix = obj.instanceMatrix;
      inst.matrixAutoUpdate = false;
      inst.matrix.copy(obj.matrixWorld);
      inst.matrixWorld.copy(obj.matrixWorld);
      inst.frustumCulled = false;
      inst.raycast = () => {};
      inst.renderOrder = 20;
      inst.userData.sourceMesh = obj;
      inst.userData.isHelper = true;
      overlayGroup.add(inst);
    } else {
      const mesh = new THREE.Mesh(obj.geometry, hoverOverlayMaterial);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(obj.matrixWorld);
      mesh.matrixWorld.copy(obj.matrixWorld);
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      mesh.renderOrder = 20;
      mesh.userData.sourceMesh = obj;
      mesh.userData.isHelper = true;
      overlayGroup.add(mesh);
    }
  });

  return overlayGroup.children.length > 0 ? overlayGroup : null;
}

export function computeSunDragAnglesFromRay(
  ray: THREE.Ray,
  center: THREE.Vector3,
  radius: number,
): { azimuthDeg: number; elevationDeg: number } | null {
  const sphere = new THREE.Sphere(center, radius);
  const hitPoint = new THREE.Vector3();
  if (ray.intersectSphere(sphere, hitPoint)) {
    const dir = hitPoint.sub(center);
    return vectorToSunAngles(dir);
  }
  const plane = new THREE.Plane(
    new THREE.Vector3(0, 1, 0),
    -center.y - radius * 0.4,
  );
  const planeHit = new THREE.Vector3();
  if (ray.intersectPlane(plane, planeHit)) {
    const dir = planeHit.sub(center);
    return vectorToSunAngles(dir);
  }
  return null;
}

export function computeGroupTransformDelta(container: GroupContainerEntry): {
  positionDelta: Vec3;
  rotationDelta: Vec3;
  scaleMult: Vec3;
} {
  const root = container.root;
  const [px, py, pz] = container.pivot;
  return {
    positionDelta: [
      round4(root.position.x - px),
      round4(root.position.y - py),
      round4(root.position.z - pz),
    ],
    rotationDelta: [
      round4(root.rotation.x),
      round4(root.rotation.y),
      round4(root.rotation.z),
    ],
    scaleMult: [
      round4(Math.max(0.05, root.scale.x)),
      round4(Math.max(0.05, root.scale.y)),
      round4(Math.max(0.05, root.scale.z)),
    ],
  };
}

export function computeElementTransformDelta(
  obj: THREE.Object3D,
  baseEl: BlueprintElement,
): {
  positionDelta: Vec3;
  rotationDelta: Vec3;
  scaleMult: Vec3;
} {
  const safeDiv = (a: number, b: number) =>
    Math.abs(b) > 1e-6 ? round4(a / b) : round4(a);
  return {
    positionDelta: [
      round4(obj.position.x - baseEl.position[0]),
      round4(obj.position.y - baseEl.position[1]),
      round4(obj.position.z - baseEl.position[2]),
    ],
    rotationDelta: [
      round4(obj.rotation.x - baseEl.rotation[0]),
      round4(obj.rotation.y - baseEl.rotation[1]),
      round4(obj.rotation.z - baseEl.rotation[2]),
    ],
    scaleMult: [
      safeDiv(obj.scale.x, baseEl.scale[0]),
      safeDiv(obj.scale.y, baseEl.scale[1]),
      safeDiv(obj.scale.z, baseEl.scale[2]),
    ],
  };
}

export interface SelectionVisualState {
  selectionBox: THREE.BoxHelper | null;
  extraSelectionBoxes: THREE.BoxHelper[];
  hoverBox: THREE.BoxHelper | null;
  hoverOverlayGroup: THREE.Group | null;
}

export function clearHoverOverlayHelper(
  scene: THREE.Scene,
  visuals: SelectionVisualState,
): void {
  if (!visuals.hoverOverlayGroup) return;
  scene.remove(visuals.hoverOverlayGroup);
  // Clear references WITHOUT disposing shared BufferGeometry owned by element meshes!
  visuals.hoverOverlayGroup.clear();
  visuals.hoverOverlayGroup = null;
}

export function clearBoxHelperVisuals(
  scene: THREE.Scene,
  visuals: SelectionVisualState,
  which: 'selection' | 'hover',
): void {
  const current = which === 'selection' ? visuals.selectionBox : visuals.hoverBox;
  if (current) {
    scene.remove(current);
    current.geometry.dispose();
    (current.material as THREE.Material).dispose();
    if (which === 'selection') visuals.selectionBox = null;
    else visuals.hoverBox = null;
  }
  if (which === 'hover') {
    clearHoverOverlayHelper(scene, visuals);
  }
  if (which === 'selection' && visuals.extraSelectionBoxes.length > 0) {
    for (const extra of visuals.extraSelectionBoxes) {
      scene.remove(extra);
      extra.geometry.dispose();
      (extra.material as THREE.Material).dispose();
    }
    visuals.extraSelectionBoxes = [];
  }
}

export function refreshSelectionVisualsHelper(params: {
  scene: THREE.Scene;
  visuals: SelectionVisualState;
  transformControls: TransformControls;
  transformHelper: THREE.Object3D;
  transformMode: TransformMode;
  selectedElementId: string | null;
  selectedElementIds: readonly string[];
  selectedGroupId: string | null;
  selectedGroupIds: readonly string[];
  groupContainers: Map<string, GroupContainerEntry>;
  findElementObject: (id: string | null) => THREE.Object3D | null;
}): void {
  const {
    scene,
    visuals,
    transformControls,
    transformHelper,
    transformMode,
    selectedElementId,
    selectedElementIds,
    selectedGroupId,
    selectedGroupIds,
    groupContainers,
    findElementObject,
  } = params;

  clearBoxHelperVisuals(scene, visuals, 'selection');

  if (selectedGroupIds.length > 1) {
    for (const gid of selectedGroupIds) {
      const container = groupContainers.get(gid);
      if (!container || !hasVisibleMeshDescendant(container.offset)) continue;
      const box = createSelectionBoxHelper(scene, container.root, 0x38bdf8);
      if (!visuals.selectionBox) {
        visuals.selectionBox = box;
      } else {
        visuals.extraSelectionBoxes.push(box);
      }
    }
    transformControls.detach();
    transformHelper.visible = false;
    return;
  }

  if (selectedGroupId) {
    const container = groupContainers.get(selectedGroupId);
    const hasVisibleMember =
      container && hasVisibleMeshDescendant(container.offset);
    if (!container || !hasVisibleMember) {
      transformControls.detach();
      transformHelper.visible = false;
      return;
    }
    visuals.selectionBox = createSelectionBoxHelper(scene, container.root, 0x38bdf8);
    if (transformMode !== 'select') {
      transformControls.setMode(transformMode);
      transformControls.attach(container.root);
      transformHelper.visible = true;
    } else {
      transformControls.detach();
      transformHelper.visible = false;
    }
    return;
  }

  if (selectedElementIds.length > 1) {
    for (const id of selectedElementIds) {
      const obj = findElementObject(id);
      if (!obj) continue;
      const box = createSelectionBoxHelper(scene, obj, 0x38bdf8);
      if (!visuals.selectionBox) {
        visuals.selectionBox = box;
      } else {
        visuals.extraSelectionBoxes.push(box);
      }
    }
    transformControls.detach();
    transformHelper.visible = false;
    return;
  }

  const singleId = selectedElementIds[0] ?? selectedElementId;
  const selectedObj = findElementObject(singleId);

  if (!selectedObj) {
    transformControls.detach();
    transformHelper.visible = false;
    return;
  }

  visuals.selectionBox = createSelectionBoxHelper(scene, selectedObj, 0x38bdf8);

  if (transformMode !== 'select') {
    transformControls.setMode(transformMode);
    transformControls.attach(selectedObj);
    transformHelper.visible = true;
  } else {
    transformControls.detach();
    transformHelper.visible = false;
  }
}

export function refreshHoverVisualsHelper(params: {
  scene: THREE.Scene;
  visuals: SelectionVisualState;
  buildingRoot: THREE.Group;
  hoverOverlayMaterial: THREE.ShaderMaterial;
  backdropMode: BackdropMode;
  hoveredElementId: string | null;
  selectedElementId: string | null;
  selectedElementIds: readonly string[];
  isDraggingGizmo: boolean;
  isDraggingSun: boolean;
  findElementObject: (id: string | null) => THREE.Object3D | null;
}): void {
  const {
    scene,
    visuals,
    buildingRoot,
    hoverOverlayMaterial,
    backdropMode,
    hoveredElementId,
    selectedElementId,
    selectedElementIds,
    isDraggingGizmo,
    isDraggingSun,
    findElementObject,
  } = params;

  clearBoxHelperVisuals(scene, visuals, 'hover');
  if (
    !hoveredElementId ||
    hoveredElementId === selectedElementId ||
    selectedElementIds.includes(hoveredElementId) ||
    isDraggingGizmo ||
    isDraggingSun
  ) {
    return;
  }
  const hoverObj = findElementObject(hoveredElementId);
  if (!hoverObj) return;

  const accent = getHoverAccentColors(backdropMode);
  hoverOverlayMaterial.uniforms.uRimColor.value.set(accent.rim);
  hoverOverlayMaterial.uniforms.uFillColor.value.set(accent.fill);

  const overlayGroup = buildHoverOverlayGroupHelper(
    hoverObj,
    hoverOverlayMaterial,
    buildingRoot,
  );
  if (overlayGroup) {
    visuals.hoverOverlayGroup = overlayGroup;
    scene.add(overlayGroup);
  }

  const helper = new THREE.BoxHelper(hoverObj, accent.box);
  helper.name = 'hover_box_helper';
  helper.userData.isHelper = true;
  helper.raycast = () => {};
  const mat = helper.material as THREE.LineBasicMaterial;
  mat.transparent = true;
  mat.opacity = 0.9;
  visuals.hoverBox = helper;
  scene.add(helper);
}

export function resolveNextSelectionUpdate(params: {
  selectedElementIds: readonly string[];
  selectedGroupId: string | null;
  selectedGroupIds?: readonly string[];
  prevSelectedElementId: string | null;
  prevSelectedElementIds: readonly string[];
  prevSelectedGroupId: string | null;
  prevSelectedGroupIds: readonly string[];
  hasSelectionBox: boolean;
}): {
  changed: boolean;
  nextElementIds: string[];
  nextGroupIds: string[];
  nextSingleGroupId: string | null;
  nextPrimary: string | null;
} {
  const {
    selectedElementIds,
    selectedGroupId,
    selectedGroupIds,
    prevSelectedElementId,
    prevSelectedElementIds,
    prevSelectedGroupId,
    prevSelectedGroupIds,
    hasSelectionBox,
  } = params;

  const nextGroupIds = selectedGroupIds
    ? [...selectedGroupIds]
    : selectedGroupId
      ? [selectedGroupId]
      : [];
  const nextSingleGroupId =
    nextGroupIds.length === 1
      ? nextGroupIds[0]
      : nextGroupIds.length === 0
        ? selectedGroupId
        : null;
  const nextPrimary =
    nextGroupIds.length > 0
      ? null
      : selectedElementIds.length > 0
        ? selectedElementIds[selectedElementIds.length - 1]
        : null;
  const sameIds =
    selectedElementIds.length === prevSelectedElementIds.length &&
    selectedElementIds.every((id, idx) => id === prevSelectedElementIds[idx]);
  const sameGroups =
    nextGroupIds.length === prevSelectedGroupIds.length &&
    nextGroupIds.every((gid, idx) => gid === prevSelectedGroupIds[idx]);
  const unchanged =
    sameIds &&
    sameGroups &&
    nextSingleGroupId === prevSelectedGroupId &&
    nextPrimary === prevSelectedElementId &&
    (selectedElementIds.length === 0 && nextGroupIds.length === 0 ? true : hasSelectionBox);

  return {
    changed: !unchanged,
    nextElementIds: [...selectedElementIds],
    nextGroupIds,
    nextSingleGroupId,
    nextPrimary,
  };
}

export function performHoverRaycastStep(params: {
  point: { x: number; y: number };
  domElement: HTMLCanvasElement;
  pointerNDC: THREE.Vector2;
  raycaster: THREE.Raycaster;
  camera: THREE.Camera;
  pickElement: () => string | null;
}): { outOfBounds: boolean; hitId: string | null } {
  const { point, domElement, pointerNDC, raycaster, camera, pickElement } = params;
  const rect = domElement.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return { outOfBounds: true, hitId: null };
  }
  if (
    point.x < rect.left ||
    point.x > rect.right ||
    point.y < rect.top ||
    point.y > rect.bottom
  ) {
    return { outOfBounds: true, hitId: null };
  }
  pointerNDC.x = ((point.x - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((point.y - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);
  return { outOfBounds: false, hitId: pickElement() };
}

export function pickClickedElementId(params: {
  raycaster: THREE.Raycaster;
  buildingRoot: THREE.Group;
  buildingDeformActive: boolean;
  pickDeformAware: () => string | null;
}): string | null {
  const { raycaster, buildingRoot, buildingDeformActive, pickDeformAware } = params;
  if (buildingDeformActive) {
    return pickDeformAware();
  }
  const hits = raycaster.intersectObjects(buildingRoot.children, true);
  for (const hit of hits) {
    const resolved = resolveElementIdFromObject(hit.object);
    if (resolved) return resolved;
  }
  return null;
}

export function collectHelpersToHide(params: {
  referenceGrid: THREE.Object3D;
  transformHelper: THREE.Object3D;
  sunGizmo: THREE.Object3D;
  visuals: SelectionVisualState;
}): THREE.Object3D[] {
  const { referenceGrid, transformHelper, sunGizmo, visuals } = params;
  const list: THREE.Object3D[] = [referenceGrid, transformHelper, sunGizmo];
  if (visuals.selectionBox) list.push(visuals.selectionBox);
  if (visuals.extraSelectionBoxes.length > 0) list.push(...visuals.extraSelectionBoxes);
  if (visuals.hoverBox) list.push(visuals.hoverBox);
  if (visuals.hoverOverlayGroup) list.push(visuals.hoverOverlayGroup);
  return list;
}

export function applySunDragPointerMove(params: {
  ray: THREE.Ray;
  lightingRig: LightingRig;
  markShadowMapDirty: () => void;
  activateInteractiveAoHalfRes: () => void;
  onSunDrag?: (azimuthDeg: number, elevationDeg: number) => void;
  markViewportFrameDirty: () => void;
  requestRender: (extraFrames?: number) => void;
}): void {
  const {
    ray,
    lightingRig,
    markShadowMapDirty,
    activateInteractiveAoHalfRes,
    onSunDrag,
    markViewportFrameDirty,
    requestRender,
  } = params;
  const angles = computeSunDragAnglesFromRay(
    ray,
    lightingRig.sunGizmoCenter,
    lightingRig.sunGizmoOrbitRadius,
  );
  if (!angles) return;
  const currentCfg = lightingRig.getConfig();
  if (
    lightingRig.applyConfig({
      ...currentCfg,
      sunAzimuth: angles.azimuthDeg,
      sunElevation: angles.elevationDeg,
    })
  ) {
    markShadowMapDirty();
  }
  activateInteractiveAoHalfRes();
  onSunDrag?.(angles.azimuthDeg, angles.elevationDeg);
  markViewportFrameDirty();
  requestRender(1);
}

export function bindSceneEventListeners(params: {
  container: HTMLElement;
  domElement: HTMLCanvasElement;
  cameraRig: CameraRig;
  transformControls: TransformControls;
  onPointerDown: (event: PointerEvent) => void;
  onPointerMove: (event: PointerEvent) => void;
  onPointerUp: (event: PointerEvent) => void;
  onContextLost: (event: Event) => void;
  onContextRestored: () => void;
  onVisibilityChange: () => void;
  onResize: () => void;
  onCameraStart: () => void;
  onCameraChange: () => void;
  onCameraEnd: () => void;
  onTransformChange: () => void;
  onTransformDraggingChanged: (event: { value: unknown }) => void;
  onTransformObjectChange: () => void;
}): () => void {
  const {
    container,
    domElement,
    cameraRig,
    transformControls,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onContextLost,
    onContextRestored,
    onVisibilityChange,
    onResize,
    onCameraStart,
    onCameraChange,
    onCameraEnd,
    onTransformChange,
    onTransformDraggingChanged,
    onTransformObjectChange,
  } = params;

  cameraRig.controls.addEventListener('start', onCameraStart);
  cameraRig.controls.addEventListener('change', onCameraChange);
  cameraRig.controls.addEventListener('end', onCameraEnd);
  transformControls.addEventListener('change', onTransformChange);
  transformControls.addEventListener('dragging-changed', onTransformDraggingChanged);
  transformControls.addEventListener('objectChange', onTransformObjectChange);

  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('webglcontextlost', onContextLost, false);
  domElement.addEventListener('webglcontextrestored', onContextRestored, false);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => onResize());
    resizeObserver.observe(container);
  }

  return () => {
    resizeObserver?.disconnect();
    resizeObserver = null;
    domElement.removeEventListener('pointerdown', onPointerDown);
    domElement.removeEventListener('webglcontextlost', onContextLost, false);
    domElement.removeEventListener('webglcontextrestored', onContextRestored, false);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    cameraRig.controls.removeEventListener('start', onCameraStart);
    cameraRig.controls.removeEventListener('change', onCameraChange);
    cameraRig.controls.removeEventListener('end', onCameraEnd);
    transformControls.removeEventListener('change', onTransformChange);
    transformControls.removeEventListener('dragging-changed', onTransformDraggingChanged);
    transformControls.removeEventListener('objectChange', onTransformObjectChange);
  };
}
