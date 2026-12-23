import * as THREE from 'three';
import type { FacadeWallParams } from '../../types/blueprint';
import {
  resolveDoorList,
  resolveOpeningRow,
  type ResolvedDoor,
  type ResolvedOpeningRow,
} from '../DetailResolver';
import {
  applyUniformVertexColor,
  applyWorldBoxUVs,
  createArchedOpeningShape,
  createBeveledBox,
  createBeveledExtrudedWallPanel,
  createOpeningFrameGeometry,
  createStyledMesh,
  mergeGeometriesSafe,
  mulberry32,
  type WallCutoutSpec,
  type WallDoorCutoutSpec,
} from './bevelUtils';
import {
  resolveElementMaterial,
  type BuildableElement,
  type GeometryBuildContext,
} from './types';

type WallFace = 'front' | 'right' | 'back' | 'left';

interface FaceConfig {
  face: WallFace;
  faceWidth: number;
  position: [number, number, number];
  rotationY: number;
}

/**
 * Builds a single recessed window assembly (molded beveled stone/trim frame, projecting sill,
 * optional cross mullions, dark interior reveal, and recessed glowing arched/pointed/rect glass).
 * Placed in face-local coordinates where +Z points outward from the wall face.
 */
function buildWindowAssembly(
  row: ResolvedOpeningRow,
  cx: number,
  bottomY: number,
  winW: number,
  winH: number,
  wallThick: number,
  name: string,
  ctx: GeometryBuildContext,
): THREE.Group {
  const winGroup = new THREE.Group();
  winGroup.name = name;
  winGroup.position.set(cx, bottomY, 0);

  const frameMat = ctx.materials.getMaterial(row.frameMaterial, {
    customMaterial: ctx.materialOverrides?.[row.frameMaterial],
  });
  const glassMat = ctx.materials.getMaterial('glass', {
    colorOverride: row.glassColor,
    customMaterial: ctx.materialOverrides?.glass,
    emissive: row.glowing ? row.glassColor : '#000000',
    emissiveIntensity: row.glowing ? undefined : 0,
  });
  const recessMat = ctx.materials.getMaterial('stone', {
    colorOverride: '#4d4354',
    lockStaticColor: true,
  });

  const frameW = Math.max(0.028, Math.min(0.056, winW * 0.16));
  const frameDepth = Math.max(0.045, Math.min(row.frameDepth, wallThick * 0.72));
  const recessZ = -Math.min(wallThick * 0.52, Math.max(0.055, frameDepth * 0.75));

  // 1. 3D Molded Beveled Surround Frame + Sill + Cross Mullions merged into 1 draw call
  const frameGeos: THREE.BufferGeometry[] = [];
  const frameGeo = createOpeningFrameGeometry(winW, winH, row.style, frameW, frameDepth, false);
  frameGeo.translate(0, 0, frameDepth * 0.22);
  frameGeos.push(frameGeo);

  // 2. Projecting Beveled Stone Sill
  if (row.hasSill) {
    const sillH = Math.max(0.036, Math.min(0.06, winH * 0.12));
    const sillW = winW + frameW * 2.6;
    const sillD = frameDepth + 0.065;
    const sillGeo = createBeveledBox(sillW, sillH, sillD, Math.min(0.016, sillH * 0.4), 3);
    sillGeo.translate(0, -sillH * 0.42, sillD * 0.25);
    frameGeos.push(sillGeo);
  }

  // 3. Thin 3D Cross Mullions nestled in front of the glowing glass
  if (row.mullions && winW >= 0.14 && winH >= 0.18) {
    const barThick = Math.max(0.016, Math.min(0.026, winW * 0.075));
    const barDepth = Math.max(0.024, Math.min(0.04, Math.abs(recessZ) * 0.55));
    const mullionZ = recessZ + barDepth * 0.55;

    // Vertical center mullion
    const vBar = createBeveledBox(barThick, winH - 0.01, barDepth, barThick * 0.3, 2);
    vBar.translate(0, winH / 2, mullionZ);
    frameGeos.push(vBar);

    // Horizontal transom bar (at arch springline for arched/pointed, mid-height for rect)
    const archH = row.style === 'rect' ? winH * 0.5 : Math.min(winW / 2, winH * 0.48);
    const transomY = row.style === 'rect' ? winH * 0.52 : Math.max(winH * 0.35, winH - archH);
    const hBar = createBeveledBox(winW - 0.01, barThick, barDepth, barThick * 0.3, 2);
    hBar.translate(0, transomY, mullionZ);
    frameGeos.push(hBar);
  }

  winGroup.add(createStyledMesh(mergeGeometriesSafe(frameGeos), frameMat, 'window_frame'));

  // 4. Recessed Glowing Glass Pane matching exact arch/pointed/rect silhouette
  const glassShape = createArchedOpeningShape(0, 0, winW + 0.012, winH + 0.012, row.style, 12);
  const glassGeo = new THREE.ExtrudeGeometry(glassShape, {
    depth: 0.02,
    bevelEnabled: false,
    curveSegments: 12,
  });
  glassGeo.translate(0, -0.004, recessZ - 0.01);
  applyWorldBoxUVs(glassGeo, 1.5);
  winGroup.add(createStyledMesh(glassGeo, glassMat, 'window_glass'));

  // 5. Deep dark backing plate behind glass so no stray light leaks from behind
  const backGeo = createBeveledBox(winW + 0.03, winH + 0.03, 0.02, 0.005, 1);
  backGeo.translate(0, winH / 2, recessZ - 0.028);
  winGroup.add(createStyledMesh(backGeo, recessMat, 'window_backing'));

  return winGroup;
}

/**
 * Builds a deeply recessed arched/pointed/rect wooden door assembly with stone arch surround,
 * sculpted keystone, beveled planked timber double doors, iron straps, and stone threshold.
 */
function buildDoorAssembly(
  door: ResolvedDoor,
  doorW: number,
  doorH: number,
  wallThick: number,
  name: string,
  ctx: GeometryBuildContext,
): THREE.Group {
  const doorGroup = new THREE.Group();
  doorGroup.name = name;
  doorGroup.position.set(door.offsetX, 0, 0);

  const frameMat = ctx.materials.getMaterial(door.frameMaterial, {
    customMaterial: ctx.materialOverrides?.[door.frameMaterial],
  });
  const woodMat = ctx.materials.getMaterial(door.material, {
    customMaterial: ctx.materialOverrides?.[door.material],
    vertexColors: true,
  });
  const goldMat = ctx.materials.getMaterial('gold', {
    customMaterial: ctx.materialOverrides?.gold,
  });

  const frameW = Math.max(0.048, Math.min(0.085, doorW * 0.14));
  const frameDepth = Math.max(0.06, Math.min(door.frameDepth, wallThick * 0.85));
  const recessZ = -Math.min(wallThick * 0.58, Math.max(0.08, frameDepth * 0.85));

  // 1-3. U-shaped Stone Arch Surround + Keystone + Threshold merged into 1 draw call
  const doorFrameGeos: THREE.BufferGeometry[] = [];
  const frameGeo = createOpeningFrameGeometry(doorW, doorH, door.style, frameW, frameDepth, true);
  frameGeo.translate(0, 0, frameDepth * 0.25);
  doorFrameGeos.push(frameGeo);

  if (door.hasKeystone) {
    const ksW = Math.max(0.075, frameW * 1.45);
    const ksH = Math.max(0.095, frameW * 1.85);
    const ksD = frameDepth + 0.04;
    const ksGeo = createBeveledBox(ksW, ksH, ksD, 0.018, 3);
    ksGeo.translate(0, doorH + frameW * 0.45, frameDepth * 0.32);
    doorFrameGeos.push(ksGeo);
  }

  const stepH = 0.045;
  const stepGeo = createBeveledBox(doorW + frameW * 2.2, stepH, frameDepth + 0.14, 0.016, 3);
  stepGeo.translate(0, stepH / 2, frameDepth * 0.25);
  doorFrameGeos.push(stepGeo);

  doorGroup.add(createStyledMesh(mergeGeometriesSafe(doorFrameGeos), frameMat, 'door_frame'));

  // 4. Recessed Planked Timber Door Panel
  const doorShape = createArchedOpeningShape(0, 0, doorW + 0.02, doorH + 0.02, door.style, 14);
  const doorSlab = new THREE.ExtrudeGeometry(doorShape, {
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.008,
    bevelSegments: 2,
    curveSegments: 12,
  });
  doorSlab.translate(0, 0, recessZ - 0.03);
  applyWorldBoxUVs(doorSlab, 1.5);
  applyUniformVertexColor(doorSlab, 0.94, 0.92, 0.9);

  const woodGeos: THREE.BufferGeometry[] = [doorSlab];
  const plankCount = door.doubleDoor ? 4 : 3;
  const plankW = (doorW - 0.04) / plankCount;
  const plankH = Math.max(0.15, doorH - (door.style === 'rect' ? 0.05 : doorW * 0.36));

  for (let i = 0; i < plankCount; i++) {
    const px = -doorW / 2 + 0.02 + (i + 0.5) * plankW;
    const plank = createBeveledBox(plankW - 0.014, plankH, 0.024, 0.008, 2);
    plank.translate(px, plankH / 2 + 0.03, recessZ + 0.016);
    const shade = 0.89 + (i % 2) * 0.08;
    applyUniformVertexColor(plank, shade, shade * 0.98, shade * 0.95);
    woodGeos.push(plank);
  }

  // Horizontal cross rails
  for (const ry of [plankH * 0.26, plankH * 0.72]) {
    const rail = createBeveledBox(doorW - 0.05, 0.045, 0.026, 0.009, 2);
    rail.translate(0, ry, recessZ + 0.026);
    applyUniformVertexColor(rail, 0.84, 0.81, 0.78);
    woodGeos.push(rail);
  }

  const mergedWood = mergeGeometriesSafe(woodGeos);
  doorGroup.add(createStyledMesh(mergedWood, woodMat, 'door_timber'));

  // 5. Brass / Gold Door Handles (ring knobs)
  const handleGeos: THREE.BufferGeometry[] = [];
  const handleY = Math.min(doorH * 0.44, 0.45);
  const offsets = door.doubleDoor ? [-0.048, 0.048] : [doorW * 0.28];
  for (const hx of offsets) {
    const ring = new THREE.TorusGeometry(0.024, 0.007, 8, 14);
    ring.translate(hx, handleY, recessZ + 0.042);
    applyWorldBoxUVs(ring);
    handleGeos.push(ring);
  }
  doorGroup.add(createStyledMesh(mergeGeometriesSafe(handleGeos), goldMat, 'door_handles'));

  return doorGroup;
}

/**
 * Generates a stylized architectural wall mass (`facade_wall`) with:
 * - True 3D recessed arched/pointed/rect windows & doors carved via 2D Shape + beveled ExtrudeGeometry
 * - Full parametric Detail Level consolidation (3 -> 2 -> 1) via DetailResolver with strict narrow-wall safety
 * - 3D molded beveled window/door surrounds, sills, mullions, glowing panes, keystones, planked doors
 * - Corner stone quoins, split base plinth, horizontal stringcourses, and two-tier beveled cornice
 */
export function buildFacadeWall(
  element: BuildableElement,
  ctx: GeometryBuildContext,
): THREE.Group {
  const p = element.params as FacadeWallParams;
  const group = new THREE.Group();
  group.name = element.name || 'facade_wall';

  const w = Math.max(0.35, p.width);
  const h = Math.max(0.4, p.height);
  const d = Math.max(0.35, p.depth);
  const wallT = Math.max(0.08, Math.min(p.wallThickness ?? 0.22, Math.min(w, d) * 0.38));
  const bevel = Math.min(p.bevelSize ?? 0.035, 0.045, wallT * 0.25);

  const wallMat = resolveElementMaterial(element, ctx, 'wall', { isPrimary: true });
  const trimMat = ctx.materials.getMaterial('trim', {
    customMaterial: ctx.materialOverrides?.trim,
  });
  const stoneMat = ctx.materials.getMaterial('stone', {
    customMaterial: ctx.materialOverrides?.stone,
    vertexColors: true,
  });

  const faces: FaceConfig[] = [
    { face: 'front', faceWidth: w, position: [0, 0, d / 2], rotationY: 0 },
    { face: 'back', faceWidth: w, position: [0, 0, -d / 2], rotationY: Math.PI },
    { face: 'right', faceWidth: d, position: [w / 2, 0, 0], rotationY: Math.PI / 2 },
    { face: 'left', faceWidth: d, position: [-w / 2, 0, 0], rotationY: -Math.PI / 2 },
  ];

  // Track faces that contain doors so base plinth splits cleanly around doorways
  const faceDoorsMap: Record<WallFace, ResolvedDoor[]> = {
    front: [],
    right: [],
    back: [],
    left: [],
  };

  for (const cfg of faces) {
    const faceGroup = new THREE.Group();
    faceGroup.name = `face_${cfg.face}`;
    faceGroup.position.set(cfg.position[0], cfg.position[1], cfg.position[2]);
    faceGroup.rotation.y = cfg.rotationY;

    // Slight Z-inset on side faces prevents any corner z-fighting with front/back faces
    const isSide = cfg.face === 'left' || cfg.face === 'right';
    const panelWidth = isSide ? Math.max(0.2, cfg.faceWidth - 0.008) : cfg.faceWidth;

    // Resolve doors for this face
    const rawDoors = resolveDoorList(p.doors?.[cfg.face], panelWidth, ctx.detailLevel);
    const doorCutouts: WallDoorCutoutSpec[] = [];
    const acceptedDoors: ResolvedDoor[] = [];

    for (let i = 0; i < rawDoors.length; i++) {
      const door = rawDoors[i];
      const clampedH = Math.min(door.height, h - (p.cornice ? p.corniceHeight + 0.08 : 0.12));
      const clampedW = Math.min(door.width, panelWidth - 0.16);
      if (clampedH < 0.16 || clampedW < 0.12) continue;

      doorCutouts.push({
        cx: door.offsetX,
        width: clampedW,
        height: clampedH,
        style: door.style,
      });
      acceptedDoors.push({ ...door, width: clampedW, height: clampedH });

      const doorObj = buildDoorAssembly(
        door,
        clampedW,
        clampedH,
        wallT,
        `opening_${cfg.face}_door_${i}`,
        ctx,
      );
      faceGroup.add(doorObj);
    }
    faceDoorsMap[cfg.face] = acceptedDoors;

    // Resolve window rows for this face
    const rawRows = p.openings?.[cfg.face] ?? [];
    const windowCutouts: WallCutoutSpec[] = [];
    const acceptedRects: Array<{ x0: number; x1: number; y0: number; y1: number }> = [];

    const minWinY = Math.max(0.08, (p.plinthHeight ?? 0) + 0.04);
    const maxWinTop = h - (p.cornice ? (p.corniceHeight ?? 0.12) + 0.06 : 0.08);

    rawRows.forEach((spec, rowIdx) => {
      const resolved = resolveOpeningRow(spec, panelWidth, ctx.detailLevel);
      if (!resolved) return;

      const winW = resolved.width;
      const winH = Math.min(resolved.height, Math.max(0.1, maxWinTop - minWinY));
      const y0 = Math.max(minWinY, Math.min(resolved.rowY, maxWinTop - winH));
      if (y0 + winH > h - 0.05 || winH < 0.09) return;

      resolved.positionsX.forEach((cx, winIdx) => {
        const x0 = cx - winW / 2;
        const x1 = cx + winW / 2;
        const y1 = y0 + winH;

        // Verify window sits inside safe wall bounds
        if (x0 < -panelWidth / 2 + 0.05 || x1 > panelWidth / 2 - 0.05) return;

        // Ensure window does not collide with doors
        for (const dCut of doorCutouts) {
          if (
            x1 + 0.04 > dCut.cx - dCut.width / 2 &&
            x0 - 0.04 < dCut.cx + dCut.width / 2 &&
            y0 < dCut.height + 0.05
          ) {
            return;
          }
        }

        // Ensure window does not collide with another accepted window row
        for (const r of acceptedRects) {
          if (x1 + 0.035 > r.x0 && x0 - 0.035 < r.x1 && y1 + 0.035 > r.y0 && y0 - 0.035 < r.y1) {
            return;
          }
        }

        acceptedRects.push({ x0, x1, y0, y1 });
        windowCutouts.push({ cx, bottomY: y0, width: winW, height: winH, style: resolved.style });

        const winObj = buildWindowAssembly(
          resolved,
          cx,
          y0,
          winW,
          winH,
          wallT,
          `opening_${cfg.face}_${rowIdx}_${winIdx}`,
          ctx,
        );
        faceGroup.add(winObj);
      });
    });

    // Build beveled wall panel (carved with ExtrudeGeometry if it has openings/doors)
    let panelGeo: THREE.BufferGeometry;
    if (windowCutouts.length > 0 || doorCutouts.length > 0) {
      panelGeo = createBeveledExtrudedWallPanel(
        panelWidth,
        h,
        wallT,
        windowCutouts,
        bevel,
        doorCutouts,
      );
      panelGeo.translate(0, 0, -wallT / 2);
    } else {
      panelGeo = createBeveledBox(panelWidth, h, wallT, bevel, 3);
      panelGeo.translate(0, h / 2, -wallT / 2);
    }

    faceGroup.add(createStyledMesh(panelGeo, wallMat, `wall_panel_${cfg.face}`));
    group.add(faceGroup);
  }

  // Interior solid opaque core (blocks any light leaks across opposite windows)
  const coreW = w - wallT * 2 - 0.03;
  const coreD = d - wallT * 2 - 0.03;
  if (coreW > 0.08 && coreD > 0.08) {
    const coreMat = ctx.materials.getMaterial('stone', {
      colorOverride: '#504759',
      lockStaticColor: true,
    });
    const coreGeo = createBeveledBox(coreW, Math.max(0.1, h - 0.06), coreD, 0.02, 1);
    coreGeo.translate(0, (h - 0.06) / 2 + 0.02, 0);
    group.add(createStyledMesh(coreGeo, coreMat, 'wall_interior_core'));
  }

  // Solid beveled top cap closing the roof plane cleanly
  const topCapH = Math.min(0.08, h * 0.15);
  const topCapGeo = createBeveledBox(
    Math.max(0.1, w - 0.03),
    topCapH,
    Math.max(0.1, d - 0.03),
    0.022,
    2,
  );
  topCapGeo.translate(0, h - topCapH / 2 - 0.005, 0);
  group.add(createStyledMesh(topCapGeo, wallMat, 'wall_top_cap'));

  // Architectural Base Plinth (splits cleanly around doors so doorways stay clear!)
  const plinthH = p.plinthHeight ?? 0.14;
  if (plinthH > 0.015) {
    const plinthGeos: THREE.BufferGeometry[] = [];
    const out = 0.035;
    const stripT = 0.065;

    const addPlinthStrip = (
      faceWidth: number,
      doors: ResolvedDoor[],
      place: (cx: number, segW: number) => void,
    ) => {
      const sorted = [...doors].sort((a, b) => a.offsetX - b.offsetX);
      let cursor = -faceWidth / 2 - out;
      const end = faceWidth / 2 + out;
      for (const door of sorted) {
        const dLeft = door.offsetX - door.width / 2 - 0.06;
        const dRight = door.offsetX + door.width / 2 + 0.06;
        if (dLeft - cursor > 0.06) {
          place((cursor + dLeft) / 2, dLeft - cursor);
        }
        cursor = Math.max(cursor, dRight);
      }
      if (end - cursor > 0.06) {
        place((cursor + end) / 2, end - cursor);
      }
    };

    const pushPlinth = (bw: number, bd: number, tx: number, tz: number) => {
      const geo = createBeveledBox(bw, plinthH, bd, Math.min(0.022, plinthH * 0.35), 3);
      geo.translate(tx, plinthH / 2, tz);
      applyUniformVertexColor(geo, 0.94, 0.93, 0.92);
      plinthGeos.push(geo);
    };

    addPlinthStrip(w, faceDoorsMap.front, (cx, sw) => pushPlinth(sw, stripT, cx, d / 2 + out - stripT / 2));
    addPlinthStrip(w, faceDoorsMap.back, (cx, sw) => pushPlinth(sw, stripT, cx, -d / 2 - out + stripT / 2));
    addPlinthStrip(d, faceDoorsMap.right, (cz, sd) => pushPlinth(stripT, sd, w / 2 + out - stripT / 2, cz));
    addPlinthStrip(d, faceDoorsMap.left, (cz, sd) => pushPlinth(stripT, sd, -w / 2 - out + stripT / 2, cz));

    if (plinthGeos.length > 0) {
      group.add(createStyledMesh(mergeGeometriesSafe(plinthGeos), stoneMat, 'wall_plinth'));
    }
  }

  // Two-Tier Top Beveled Cornice
  const corniceH = p.corniceHeight ?? 0.12;
  if (p.cornice && corniceH > 0.015) {
    const corniceGeos: THREE.BufferGeometry[] = [];
    // Lower molding fillet
    const subH = corniceH * 0.42;
    const subGeo = createBeveledBox(w + 0.08, subH, d + 0.08, Math.min(0.02, subH * 0.4), 2);
    subGeo.translate(0, h - corniceH + subH / 2, 0);
    corniceGeos.push(subGeo);

    // Upper projecting beveled crown
    const crownH = corniceH * 0.62;
    const crownGeo = createBeveledBox(w + 0.15, crownH, d + 0.15, Math.min(0.028, crownH * 0.42), 3);
    crownGeo.translate(0, h - crownH / 2 + 0.008, 0);
    corniceGeos.push(crownGeo);

    group.add(createStyledMesh(mergeGeometriesSafe(corniceGeos), trimMat, 'wall_cornice'));
  }

  // Horizontal Stringcourses (pure show/hide sub-detail node at detailLevel >= 30)
  if (
    p.stringCourseY &&
    p.stringCourseY.length > 0 &&
    (ctx.includeSubDetailNodes || ctx.detailLevel >= 30)
  ) {
    const scGeos: THREE.BufferGeometry[] = [];
    for (const sy of p.stringCourseY) {
      if (sy <= plinthH + 0.04 || sy >= h - corniceH - 0.04) continue;
      const scGeo = createBeveledBox(w + 0.075, 0.062, d + 0.075, 0.02, 2);
      scGeo.translate(0, sy, 0);
      scGeos.push(scGeo);
    }
    if (scGeos.length > 0) {
      const scMesh = createStyledMesh(mergeGeometriesSafe(scGeos), trimMat, 'wall_stringcourses');
      scMesh.userData.subMinDetail = 30;
      scMesh.visible = ctx.detailLevel >= 30;
      group.add(scMesh);
    }
  }

  // Corner Stone Quoins (staggered alternating long/short corner stone blocks)
  if (p.quoins && ctx.detailLevel >= 35) {
    const rng = mulberry32(91);
    const quoinGeos: THREE.BufferGeometry[] = [];
    const startY = plinthH + 0.02;
    const endY = h - (p.cornice ? corniceH + 0.02 : 0.02);
    const spanY = endY - startY;
    if (spanY > 0.25) {
      const targetQH = ctx.detailLevel >= 70 ? 0.18 : 0.26;
      const count = Math.max(2, Math.round(spanY / targetQH));
      const qh = spanY / count;
      const longSide = Math.min(0.18, Math.min(w, d) * 0.14);
      const shortSide = longSide * 0.62;
      const proud = 0.024;

      const corners: Array<[number, number]> = [
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ];

      const qHeight = Math.max(0.04, qh - 0.016);
      const qBevel = Math.min(0.022, qh * 0.28);
      const baseLongX = createBeveledBox(longSide, qHeight, shortSide, qBevel, 2);
      const baseShortX = createBeveledBox(shortSide, qHeight, longSide, qBevel, 2);

      for (const [sx, sz] of corners) {
        for (let i = 0; i < count; i++) {
          const isLongX = i % 2 === 0;
          const qx = isLongX ? longSide : shortSide;
          const qz = isLongX ? shortSide : longSide;
          const cy = startY + (i + 0.5) * qh;

          const geo = (isLongX ? baseLongX : baseShortX).clone();
          geo.translate(
            sx * (w / 2 + proud - qx / 2),
            cy,
            sz * (d / 2 + proud - qz / 2),
          );
          const shade = 0.96 + (rng() * 2 - 1) * 0.05;
          applyUniformVertexColor(geo, shade, shade * 0.995, shade * 0.985);
          quoinGeos.push(geo);
        }
      }
      baseLongX.dispose();
      baseShortX.dispose();
    }
    if (quoinGeos.length > 0) {
      group.add(createStyledMesh(mergeGeometriesSafe(quoinGeos), stoneMat, 'wall_quoins'));
    }
  }

  return group;
}
