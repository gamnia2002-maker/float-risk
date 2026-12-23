import {
  ACESFilmicToneMapping, Color, DirectionalLight, DoubleSide, Fog, HemisphereLight, Mesh,
  MeshBasicMaterial, PerspectiveCamera, Plane, PlaneGeometry, Raycaster, RingGeometry,
  Scene, Vector2, Vector3, WebGLRenderer, type Intersection,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { WATER_Y } from '../sim/config';
import type { SimulationSnapshot } from '../sim/engine';
import type { Vec3 } from '../sim/types';
import { createParticles } from './particles';
import { buildSite } from './siteBuilder';
import { createReservoirIBL, SUN_DIRECTION } from './assets/TextureFactory';
import { createWaterMaterial, updateWaterMaterial } from './waterShader';

export type CameraPreset = 'overview' | 'xray' | 'station';
export type SceneMetrics = { fps: number; frameTimeMs: number; drawCalls: number; triangles: number; dpr: number };

const PRESETS = {
  overview: { target: new Vector3(0, 0, -9), offset: new Vector3(53, 62, 66) },
  xray: { target: new Vector3(0, -3.1, -4), offset: new Vector3(45, 28, 52) },
  station: { target: new Vector3(0, 0.9, -41), offset: new Vector3(16, 15, 21) },
};

export function createSceneManager(canvas: HTMLCanvasElement, onTarget: (position: Vec3, id?: string) => void) {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
  if (!context) return null;
  const renderer = new WebGLRenderer({ canvas, context });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  const scene = new Scene();
  scene.background = new Color('#bed9eb');
  scene.fog = new Fog('#bed9eb', 112, 292);
  const light = new DirectionalLight('#fff2dc', 2.24);
  light.position.copy(SUN_DIRECTION).multiplyScalar(100);
  scene.add(light, new HemisphereLight('#dcefff', '#9a9786', 1.14));
  const ibl = createReservoirIBL(renderer);
  if (ibl) {
    scene.background = scene.environment = ibl.texture;
    scene.backgroundIntensity = 0.95;
  }
  scene.environmentIntensity = 0.88;

  const camera = new PerspectiveCamera(38, 1, 0.3, 390);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.105;
  controls.minDistance = 2.5;
  controls.maxDistance = 250;
  controls.maxPolarAngle = Math.PI * 0.486;
  controls.minPolarAngle = 0.15;
  controls.enablePan = true;
  controls.zoomSpeed = 0.84;

  const site = buildSite(scene);
  const waterMaterial = createWaterMaterial();
  const water = new Mesh(new PlaneGeometry(256, 242, 76, 68), waterMaterial);
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, WATER_Y, -10);
  water.renderOrder = 1;
  scene.add(water);

  const particles = createParticles(scene);
  const ringMaterial = new MeshBasicMaterial({
    color: '#bdfbff', transparent: true, opacity: 0, forceSinglePass: true, depthTest: false, depthWrite: false, side: DoubleSide,
  });
  const ring = new Mesh(new RingGeometry(0.92, 1, 48), ringMaterial);
  ring.rotation.x = -Math.PI / 2;
  ring.renderOrder = 3;
  ring.visible = false;
  scene.add(ring);

  const metrics: SceneMetrics = { fps: 0, frameTimeMs: 0, drawCalls: 0, triangles: 0, dpr: 1 };
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const mobile = matchMedia('(max-width: 760px), (pointer: coarse)');
  const desiredPosition = new Vector3();
  const desiredTarget = new Vector3();
  let preset: CameraPreset = 'overview';
  let moving = false;
  let width = 1;
  let height = 1;
  let maxDpr = 1;
  let xrayTarget = 0;
  let xray = 0;
  let rotorAngle = 0;
  let ambientTime = 0;
  let ringStart = -Infinity;
  let lastSnapshot: SimulationSnapshot | undefined;
  let diagnostics = false;
  let diagnosticsDirty = false;
  let lastFrame = performance.now();
  let samplingTime = 0;
  let sampledFrames = 0;
  let lastDprAdjustment = lastFrame;
  let snapshotReceivedAt = lastFrame;

  function fit(): void {
    const { target, offset } = PRESETS[preset];
    const multiplier = Math.max(0.77, Math.min(1.67, 1.07 / camera.aspect));
    desiredTarget.copy(target);
    desiredPosition.copy(offset).multiplyScalar(multiplier).add(desiredTarget);
  }
  function setPreset(next: CameraPreset, immediate = false): void {
    preset = next;
    fit();
    moving = !immediate && !reducedMotion.matches;
    if (!moving) {
      camera.position.copy(desiredPosition);
      controls.target.copy(desiredTarget);
      controls.update();
    }
  }
  function setResolution(dpr: number): void {
    metrics.dpr = dpr;
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    particles.resize(height, dpr, camera.fov);
  }
  function resize(): void {
    const previousAspect = camera.aspect;
    const previousCap = maxDpr;
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    maxDpr = Math.min(devicePixelRatio || 1, mobile.matches ? 1.5 : 2);
    setResolution(previousCap === maxDpr ? Math.min(metrics.dpr, maxDpr) : maxDpr);
    if (Math.abs(previousAspect - camera.aspect) > 0.03) setPreset(preset, !lastSnapshot);
  }
  resize();
  setPreset('overview', true);
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  mobile.addEventListener('change', resize);
  controls.addEventListener('start', () => { moving = false; });

  const pointer = new Vector2();
  const raycaster = new Raycaster();
  const waterPlane = new Plane(new Vector3(0, 1, 0), -WATER_Y);
  const waterPoint = new Vector3();
  const hits: Intersection[] = [];
  const activePointers = new Set<number>();
  let gesture: { id: number; x: number; y: number } | undefined;
  canvas.addEventListener('pointerdown', event => {
    activePointers.add(event.pointerId);
    gesture = activePointers.size === 1 && event.button === 0
      ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
  });
  function checkDrag(event: PointerEvent): void {
    if (gesture?.id === event.pointerId && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 6) {
      gesture = undefined;
    }
  }
  canvas.addEventListener('pointermove', checkDrag);
  canvas.addEventListener('pointercancel', event => {
    activePointers.delete(event.pointerId);
    gesture = undefined;
  });
  canvas.addEventListener('lostpointercapture', event => {
    activePointers.delete(event.pointerId);
    if (gesture?.id === event.pointerId) gesture = undefined;
  });
  canvas.addEventListener('pointerup', event => {
    activePointers.delete(event.pointerId);
    checkDrag(event);
    if (gesture?.id !== event.pointerId) return;
    gesture = undefined;
    const rect = canvas.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    raycaster.setFromCamera(pointer, camera);
    hits.length = 0;
    raycaster.intersectObjects(site.pickables, false, hits);
    const surface = raycaster.ray.intersectPlane(waterPlane, waterPoint);
    const submerged = xrayTarget === 1;
    const waterDistance = surface ? raycaster.ray.origin.distanceTo(surface) : Infinity;
    const hit = submerged ? hits[0] : hits.find(candidate =>
      candidate.distance < waterDistance + (candidate.instanceId === undefined ? 0.04 : 0.16));
    const position = hit?.point ?? surface ?? raycaster.ray.at(140, waterPoint);
    const id = hit?.instanceId === undefined ? undefined : site.pickIds.get(hit.object)?.[hit.instanceId];
    onTarget(position, id);
  });

  // Keyboard users can target the centre of the selected camera view.
  canvas.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onTarget(controls.target);
  });

  return {
    getMetrics: () => ({ ...metrics }),
    setCameraPreset: (next: CameraPreset) => setPreset(next),
    setCameraView(pos: Vec3, target: Vec3) {
      moving = false;
      camera.position.set(pos.x, pos.y, pos.z);
      controls.target.set(target.x, target.y, target.z);
      controls.update();
    },
    setXray: (enabled: boolean) => { xrayTarget = Number(enabled); },
    setDiagnostics(enabled: boolean) {
      diagnosticsDirty ||= diagnostics !== enabled;
      diagnostics = enabled;
    },
    showTarget(point: Vec3) {
      ring.position.set(point.x, point.y + 0.05, point.z);
      ringStart = performance.now();
      ring.visible = true;
    },
    clearEffects() {
      ring.visible = false;
      lastSnapshot = undefined;
      rotorAngle = 0;
      ambientTime = 0;
    },
    render(now: number, snapshot: SimulationSnapshot) {
      const frameTime = Math.max(0.1, now - lastFrame);
      lastFrame = now;
      const delta = Math.min(0.1, frameTime / 1000);
      if (moving) {
        const ease = 1 - Math.exp(-delta * 7);
        camera.position.lerp(desiredPosition, ease);
        controls.target.lerp(desiredTarget, ease);
        if (camera.position.distanceToSquared(desiredPosition) < 0.0004) moving = false;
      }
      controls.update();

      const previousXray = xray;
      xray = reducedMotion.matches ? xrayTarget : xray + (xrayTarget - xray) * (1 - Math.exp(-delta * 9));
      if (Math.abs(xrayTarget - xray) < 0.003) xray = xrayTarget;
      if (snapshot !== lastSnapshot || diagnosticsDirty) {
        const previous = lastSnapshot;
        lastSnapshot = snapshot;
        snapshotReceivedAt = now;
        const changed = diagnosticsDirty || !previous || snapshot.tick < previous.tick
          || previous.causalEvents.length !== snapshot.causalEvents.length
          || previous.activeIncidentIds.length > 0 || snapshot.activeIncidentIds.length > 0;
        diagnosticsDirty = false;
        if (changed) site.update(snapshot, xray, diagnostics);
        else if (xray !== previousXray) site.updateConnections(snapshot, xray);
        updateWaterMaterial(waterMaterial, snapshot, xray);
      } else if (xray !== previousXray) {
        site.updateConnections(snapshot, xray);
      }

      const elapsed = snapshot.paused ? 0 : Math.min(0.18, Math.max(0, (now - snapshotReceivedAt) / 1000));
      const time = snapshot.time + elapsed;
      if (!snapshot.paused) {
        ambientTime += delta;
        rotorAngle += delta * (0.72 + snapshot.environment.windSpeed * 0.22);
      }
      waterMaterial.uniforms.uTime.value = snapshot.causalEvents.length ? time : ambientTime;
      waterMaterial.uniforms.uXrayMode.value = xray;
      site.setShadowOpacity(xray);
      site.animateWeather(rotorAngle);
      site.animateDiagnostics(reducedMotion.matches ? 0 : ambientTime);
      particles.update(snapshot.effects, time, snapshot.environment);
      if (ring.visible) {
        const age = Math.max(0, (now - ringStart) / 950);
        ring.visible = age < 1;
        ringMaterial.opacity = Math.max(0, 1 - age);
        ring.scale.setScalar(0.85 + age * 1.8);
      }
      renderer.render(scene, camera);
      metrics.drawCalls = renderer.info.render.calls;
      metrics.triangles = renderer.info.render.triangles;
      samplingTime += frameTime;
      sampledFrames++;
      if (samplingTime >= 650) {
        metrics.frameTimeMs = Math.round(samplingTime / sampledFrames * 10) / 10;
        metrics.fps = Math.round(sampledFrames * 10000 / samplingTime) / 10;
        samplingTime = 0;
        sampledFrames = 0;
        if (now - lastDprAdjustment > 1800) {
          const next = metrics.fps < 30 ? Math.max(Math.min(maxDpr, 0.75), metrics.dpr - 0.15)
            : metrics.fps > 54 ? Math.min(maxDpr, metrics.dpr + 0.1) : metrics.dpr;
          if (next !== metrics.dpr) {
            lastDprAdjustment = now;
            setResolution(next);
          }
        }
      }
    },
  };
}
