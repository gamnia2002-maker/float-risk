import './styles.css';
import { createSceneManager, type CameraPreset } from './render/sceneManager';
import { SimulationEngine } from './sim/engine';
import { DEFAULT_SEED, FIXED_TIMESTEP, SITE_COMPONENTS } from './sim/config';
import type { IncidentInput } from './sim/incidents';
import type { Vec3 } from './sim/types';
import { createHud } from './ui/hud';

const engine = new SimulationEngine(DEFAULT_SEED);
let snapshot = engine.getSnapshot();
let running = false;
let xray = false;
let diagnostics = false;
let lastUpdate = performance.now();
let carry = 0;

const canvas = document.querySelector<HTMLCanvasElement>('#site')!;
const scene = createSceneManager(canvas, (worldPos, componentId) => {
  triggerAt({
    type: hud.getIncident(), worldPos, componentId, windSpeed: hud.getWind(), seed: hud.getSeed(),
  });
});
const hud = createHud({
  setXray,
  setDiagnostics,
  setCameraPreset,
  onPause() {
    if (snapshot.paused) engine.resume();
    else engine.pause();
    refresh();
  },
  onReplay() {
    engine.replay();
    running = true;
    restartDisplay();
  },
  onReset: () => {
    reset();
    hud.resetAssessment();
  },
});
document.getElementById('render-error')!.hidden = scene !== null;
hud.update(snapshot);

function refresh(now = performance.now()): void {
  snapshot = engine.getSnapshot();
  lastUpdate = now;
  hud.update(snapshot);
}
function restartDisplay(): void {
  carry = 0;
  scene?.clearEffects();
  hud.showTarget();
  hud.invalidateLog();
  refresh();
}
function setXray(enabled: boolean): void {
  xray = enabled;
  scene?.setXray(enabled);
  hud.setXray(enabled);
  // 水下 X 光與電氣診斷二擇一，避免圖層互相干擾。
  if (enabled && diagnostics) setDiagnostics(false);
}
function setDiagnostics(enabled: boolean): void {
  diagnostics = enabled;
  scene?.setDiagnostics(enabled);
  hud.setDiagnostics(enabled);
  if (enabled && xray) setXray(false);
}
function setCameraPreset(preset: CameraPreset): void {
  hud.setCameraPreset(preset);
  scene?.setCameraPreset(preset);
  if (preset === 'xray' || xray) setXray(preset === 'xray');
}
function reset(seed = hud.getSeed()): void {
  engine.reset(seed);
  running = false;
  restartDisplay();
}
function triggerAt(input: IncidentInput): number;
function triggerAt(type: string, position: Vec3 | string, componentId?: string | Partial<IncidentInput>): number;
function triggerAt(type: string | IncidentInput, position?: Vec3 | string, target?: string | Partial<IncidentInput>): number {
  let input: IncidentInput;
  if (typeof type === 'string') {
    const componentId = typeof position === 'string' ? position : typeof target === 'string' ? target : target?.componentId;
    const worldPos = typeof position === 'object' ? position : componentId
      ? engine.registry.getWorldPosition(engine.registry.require(componentId)) : SITE_COMPONENTS[0].position;
    input = { ...(typeof target === 'object' ? target : undefined), type, worldPos, componentId };
  } else input = type;
  const id = engine.triggerIncident(input);
  running = true;
  scene?.showTarget(input.worldPos);
  hud.showTarget(input.worldPos, input.componentId);
  refresh();
  return id;
}
function stepSim(seconds = FIXED_TIMESTEP): void {
  engine.step(seconds);
  carry = 0;
  refresh();
}

const debug = {
  engine,
  getMetrics: () => scene?.getMetrics() ?? { fps: 0, frameTimeMs: 0, drawCalls: 0, triangles: 0, dpr: 0 },
  setCameraPreset, setCameraView: (pos: Vec3, target: Vec3) => scene?.setCameraView(pos, target), setXray, setDiagnostics, setLang: hud.setLang, triggerAt, stepSim, reset, setMobilePanelOpen: hud.setMobilePanelOpen,
};
declare global {
  interface Window { __FLOAT_RISK__: typeof debug; }
}
window.__FLOAT_RISK__ = debug;

let previousFrame = performance.now();
function frame(now: number): void {
  const elapsed = Math.max(0, Math.min(0.2, (now - previousFrame) / 1000));
  previousFrame = now;
  if (running && !snapshot.paused) {
    carry += elapsed;
    if (carry >= FIXED_TIMESTEP) {
      const ticks = Math.floor(carry / FIXED_TIMESTEP);
      carry -= ticks * FIXED_TIMESTEP;
      engine.step(ticks * FIXED_TIMESTEP);
    }
  }
  const animating = snapshot.activeIncidentIds.length > 0 || snapshot.effects.length > 0;
  if (now - lastUpdate >= (animating && !snapshot.paused ? 45 : 165)) {
    refresh(now);
    if (snapshot.activeIncidentIds.length || snapshot.effects.length) running = true;
  }
  scene?.render(now, snapshot);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
