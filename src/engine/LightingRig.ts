import * as THREE from 'three';
import { DEFAULT_LIGHTING, type LightingConfig } from '../types/blueprint';

export const DEFAULT_SUN_RADIUS = 24;

/**
 * Computes world-space sun position from azimuth (degrees from +Z toward +X)
 * and elevation (degrees above XZ ground plane).
 */
export function computeSunPosition(
  azimuthDeg: number,
  elevationDeg: number,
  radius: number = DEFAULT_SUN_RADIUS,
): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(elevationDeg);
  const cosEl = Math.cos(el);
  return new THREE.Vector3(
    radius * cosEl * Math.sin(az),
    radius * Math.sin(el),
    radius * cosEl * Math.cos(az),
  );
}

/**
 * Converts a world-space vector from orbit center to sun handle back into
 * clamped (azimuthDeg, elevationDeg).
 */
export function vectorToSunAngles(dirFromCenter: THREE.Vector3): {
  azimuthDeg: number;
  elevationDeg: number;
} {
  const n = dirFromCenter.clone().normalize();
  const clampedY = Math.max(Math.sin(THREE.MathUtils.degToRad(8)), Math.min(Math.sin(THREE.MathUtils.degToRad(85)), n.y));
  const elevationDeg = THREE.MathUtils.radToDeg(Math.asin(clampedY));
  const azimuthDeg = THREE.MathUtils.radToDeg(Math.atan2(n.x, n.z));
  return {
    azimuthDeg: Math.round(azimuthDeg * 10) / 10,
    elevationDeg: Math.round(elevationDeg * 10) / 10,
  };
}

export class LightingRig {
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly fillLight: THREE.DirectionalLight;
  public readonly shadowCatcher: THREE.Mesh;
  public readonly sunGizmo: THREE.Group;

  public sunGizmoOrbitRadius: number = 5.5;
  public readonly sunGizmoCenter: THREE.Vector3 = new THREE.Vector3(0, 1.2, 0);

  private readonly scene: THREE.Scene;
  private readonly sunGizmoOrb: THREE.Mesh;
  private readonly sunGizmoRing: THREE.Mesh;
  private readonly sunGizmoRay: THREE.Line;
  private pmremTarget: THREE.WebGLRenderTarget | null = null;
  private lastConfig: LightingConfig = { ...DEFAULT_LIGHTING };
  private lastShadowKey: string = '';

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // 1. Primary Key Sun Light (warm sunlight + crisp soft shadows)
    this.sunLight = new THREE.DirectionalLight(
      DEFAULT_LIGHTING.sunColor,
      DEFAULT_LIGHTING.sunIntensity,
    );
    this.sunLight.name = 'studio_sun_light';
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.radius = DEFAULT_LIGHTING.shadowSoftness;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 65;
    this.sunLight.shadow.camera.left = -7;
    this.sunLight.shadow.camera.right = 7;
    this.sunLight.shadow.camera.top = 7;
    this.sunLight.shadow.camera.bottom = -7;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // 2. Hemisphere Sky + Warm Ground Bounce Light
    this.hemiLight = new THREE.HemisphereLight(
      DEFAULT_LIGHTING.hemiSkyColor,
      DEFAULT_LIGHTING.hemiGroundColor,
      DEFAULT_LIGHTING.hemiIntensity,
    );
    this.hemiLight.name = 'studio_hemi_light';
    this.scene.add(this.hemiLight);

    // 3. Soft Cool-Lavender Rim / Fill Light opposite the sun
    this.fillLight = new THREE.DirectionalLight(
      DEFAULT_LIGHTING.fillColor,
      DEFAULT_LIGHTING.fillIntensity,
    );
    this.fillLight.name = 'studio_fill_light';
    this.fillLight.castShadow = false;
    this.scene.add(this.fillLight);

    // 4. Dedicated Ground Shadow Catcher Plane at Y=0 (tinted lavender)
    const catcherGeo = new THREE.PlaneGeometry(48, 48);
    catcherGeo.rotateX(-Math.PI / 2);
    const catcherMat = new THREE.ShadowMaterial({
      color: new THREE.Color(DEFAULT_LIGHTING.shadowTint),
      opacity: DEFAULT_LIGHTING.shadowOpacity,
      transparent: true,
      depthWrite: false,
    });
    this.shadowCatcher = new THREE.Mesh(catcherGeo, catcherMat);
    this.shadowCatcher.name = 'ground_shadow_catcher';
    this.shadowCatcher.position.y = 0.001;
    this.shadowCatcher.receiveShadow = true;
    this.shadowCatcher.castShadow = false;
    this.shadowCatcher.raycast = () => {};
    this.scene.add(this.shadowCatcher);

    // 5. Interactive 3D Sun Orbital Handle Gizmo (hidden until toggled ON)
    this.sunGizmo = new THREE.Group();
    this.sunGizmo.name = 'sun_gizmo';
    this.sunGizmo.userData.isHelper = true;
    this.sunGizmo.visible = false;

    const orbGeo = new THREE.SphereGeometry(0.32, 24, 18);
    const orbMat = new THREE.MeshBasicMaterial({
      color: 0xffd269,
    });
    this.sunGizmoOrb = new THREE.Mesh(orbGeo, orbMat);
    this.sunGizmoOrb.name = 'sun_handle';
    this.sunGizmoOrb.userData.isSunHandle = true;
    this.sunGizmoOrb.userData.isHelper = true;
    this.sunGizmo.add(this.sunGizmoOrb);

    const ringGeo = new THREE.RingGeometry(0.4, 0.48, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xfff3c4,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.sunGizmoRing = new THREE.Mesh(ringGeo, ringMat);
    this.sunGizmoRing.name = 'sun_handle_ring';
    this.sunGizmoRing.userData.isSunHandle = true;
    this.sunGizmoRing.userData.isHelper = true;
    this.sunGizmo.add(this.sunGizmoRing);

    const rayGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 5, 0),
    ]);
    const rayMat = new THREE.LineBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    this.sunGizmoRay = new THREE.Line(rayGeo, rayMat);
    this.sunGizmoRay.name = 'sun_gizmo_ray';
    this.sunGizmoRay.userData.isHelper = true;
    this.sunGizmoRay.raycast = () => {};
    this.sunGizmo.add(this.sunGizmoRay);

    this.scene.add(this.sunGizmo);

    this.applyConfig(DEFAULT_LIGHTING);
  }

  public applyConfig(config: LightingConfig, sceneBounds?: THREE.Box3): boolean {
    this.lastConfig = { ...config };

    // Update target center and tight shadow frustum around sceneBounds
    if (sceneBounds && !sceneBounds.isEmpty()) {
      sceneBounds.getCenter(this.sunGizmoCenter);
      const sphere = sceneBounds.getBoundingSphere(new THREE.Sphere());
      const radius = Math.max(1.5, sphere.radius);
      const halfFrustum = Math.max(4.5, Math.min(18, radius * 1.45));

      this.sunLight.shadow.camera.left = -halfFrustum;
      this.sunLight.shadow.camera.right = halfFrustum;
      this.sunLight.shadow.camera.top = halfFrustum;
      this.sunLight.shadow.camera.bottom = -halfFrustum;
      this.sunLight.shadow.camera.near = 1;
      this.sunLight.shadow.camera.far = DEFAULT_SUN_RADIUS + radius * 3.5;
      this.sunLight.shadow.camera.updateProjectionMatrix();

      this.sunGizmoOrbitRadius = Math.max(4.2, Math.min(12, radius * 1.35));
    }

    // Position sun light relative to building center
    const sunOffset = computeSunPosition(
      config.sunAzimuth,
      config.sunElevation,
      DEFAULT_SUN_RADIUS,
    );
    this.sunLight.target.position.copy(this.sunGizmoCenter);
    this.sunLight.position.copy(this.sunGizmoCenter).add(sunOffset);
    this.sunLight.color.set(config.sunColor);
    this.sunLight.intensity = config.sunIntensity;
    this.sunLight.shadow.radius = config.shadowSoftness;
    this.sunLight.target.updateMatrixWorld();

    // Update fill/rim light opposite azimuth for warm-key / cool-shadow contrast
    const fillAzimuth = config.sunAzimuth + 155;
    const fillElevation = Math.max(20, Math.min(55, config.sunElevation * 0.65));
    const fillOffset = computeSunPosition(fillAzimuth, fillElevation, 18);
    this.fillLight.position.copy(this.sunGizmoCenter).add(fillOffset);
    this.fillLight.color.set(config.fillColor);
    this.fillLight.intensity = config.fillIntensity;

    // Update hemisphere light
    this.hemiLight.color.set(config.hemiSkyColor);
    this.hemiLight.groundColor.set(config.hemiGroundColor);
    this.hemiLight.intensity = config.hemiIntensity;

    // Update ground shadow catcher (color and opacity are uniforms; no needsUpdate needed)
    const catcherMat = this.shadowCatcher.material as THREE.ShadowMaterial;
    catcherMat.color.set(config.shadowTint);
    catcherMat.opacity = config.shadowOpacity;

    // Update studio environment intensity if present
    if ('environmentIntensity' in this.scene) {
      this.scene.environmentIntensity = config.envIntensity;
    }

    // Update 3D sun handle gizmo position & ray
    const gizmoPos = this.sunGizmoCenter
      .clone()
      .add(computeSunPosition(config.sunAzimuth, config.sunElevation, this.sunGizmoOrbitRadius));
    this.sunGizmoOrb.position.copy(gizmoPos);
    this.sunGizmoRing.position.copy(gizmoPos);
    this.sunGizmoRing.lookAt(this.sunGizmoCenter);

    const rayPosAttr = this.sunGizmoRay.geometry.getAttribute('position') as THREE.BufferAttribute;
    rayPosAttr.setXYZ(0, this.sunGizmoCenter.x, this.sunGizmoCenter.y, this.sunGizmoCenter.z);
    rayPosAttr.setXYZ(1, gizmoPos.x, gizmoPos.y, gizmoPos.z);
    rayPosAttr.needsUpdate = true;
    this.sunGizmoRay.geometry.computeBoundingSphere();

    const sc = this.sunLight.shadow.camera;
    const shadowKey = `${this.sunLight.position.x.toFixed(3)},${this.sunLight.position.y.toFixed(3)},${this.sunLight.position.z.toFixed(3)}|${sc.right.toFixed(3)},${sc.far.toFixed(3)}|${config.shadowSoftness.toFixed(3)}`;
    const shadowChanged = shadowKey !== this.lastShadowKey;
    this.lastShadowKey = shadowKey;
    return shadowChanged;
  }

  public getConfig(): LightingConfig {
    return { ...this.lastConfig };
  }

  public setSunGizmoVisible(visible: boolean): void {
    this.sunGizmo.visible = visible;
  }

  public setShadowCatcherVisible(visible: boolean): void {
    this.shadowCatcher.visible = visible;
  }

  /**
   * Builds a procedural studio PMREM environment map with a warm key dome on the
   * front-left and soft cool-lavender ambient bounce on the opposite hemisphere,
   * giving satin gold accents and matte plaster silky Screen-2 reflections.
   */
  public initStudioEnvironment(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
  ): void {
    if (this.pmremTarget) {
      this.pmremTarget.dispose();
      this.pmremTarget = null;
    }

    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color('#6474ab');

    // Painterly two-temperature studio dome (warm golden key vs deep twilight-indigo shadow fill & ochre ground bounce)
    const domeGeo = new THREE.SphereGeometry(20, 24, 16);
    const domeMat = new THREE.MeshBasicMaterial({
      color: '#6b7db8',
      side: THREE.BackSide,
    });
    envScene.add(new THREE.Mesh(domeGeo, domeMat));

    const createPanel = (
      color: string,
      pos: [number, number, number],
      scale: [number, number, number],
    ) => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
      );
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.scale.set(scale[0], scale[1], scale[2]);
      mesh.lookAt(0, 0, 0);
      envScene.add(mesh);
      return mesh;
    };

    // Warm golden-amber sunlit key softbox (front-left-top)
    const keyPanel = createPanel('#ffd58c', [-9, 10, 8], [14, 12, 1]);
    // Crisp clear cerulean skylight overhead
    const topPanel = createPanel('#9cc4fb', [0, 14, 0], [14, 14, 1]);
    // Rich indigo-violet shadow fill (right-back)
    const rimPanel = createPanel('#523f8a', [11, 5, -9], [14, 10, 1]);
    // Warm sunlit terracotta-ochre ground bounce (under eaves & balconies)
    const groundPanel = createPanel('#c69262', [0, -10, 0], [20, 20, 1]);

    this.pmremTarget = pmrem.fromScene(envScene, 0.04);
    scene.environment = this.pmremTarget.texture;
    if ('environmentIntensity' in scene) {
      scene.environmentIntensity = this.lastConfig.envIntensity;
    }

    // Dispose temporary env scene geometry/materials and generator
    for (const mesh of [keyPanel, topPanel, rimPanel, groundPanel]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    domeGeo.dispose();
    domeMat.dispose();
    pmrem.dispose();
  }

  public dispose(): void {
    this.scene.remove(this.sunLight);
    this.scene.remove(this.sunLight.target);
    this.scene.remove(this.hemiLight);
    this.scene.remove(this.fillLight);
    this.scene.remove(this.shadowCatcher);
    this.scene.remove(this.sunGizmo);

    this.shadowCatcher.geometry.dispose();
    (this.shadowCatcher.material as THREE.Material).dispose();

    this.sunGizmoOrb.geometry.dispose();
    (this.sunGizmoOrb.material as THREE.Material).dispose();
    this.sunGizmoRing.geometry.dispose();
    (this.sunGizmoRing.material as THREE.Material).dispose();
    this.sunGizmoRay.geometry.dispose();
    (this.sunGizmoRay.material as THREE.Material).dispose();

    if (this.pmremTarget) {
      if (this.scene.environment === this.pmremTarget.texture) {
        this.scene.environment = null;
      }
      this.pmremTarget.dispose();
      this.pmremTarget = null;
    }
  }
}
