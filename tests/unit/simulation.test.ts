import { describe, expect, it } from 'vitest';
import { createPbrTextures, createReservoirIBL } from '../../src/render/textures';
import { createWaterMaterial, MAX_WATER_RIPPLES, updateWaterMaterial } from '../../src/render/waterShader';
import { CLAIMS_PARAMETERS, FIXED_TIMESTEP, SEABED_Y, SITE_LAYOUT, SITE_RATINGS } from '../../src/sim/config';
import { SimulationEngine, type SimulationSnapshot } from '../../src/sim/engine';
import type { IncidentInput } from '../../src/sim/incidents';
import { Mulberry32, type ComponentKind } from '../../src/sim/types';

function component(snapshot: SimulationSnapshot, id: string) {
  const match = snapshot.components.find(item => item.id === id);
  if (!match) throw new Error(`找不到測試元件 / Missing test component: ${id}`);
  return match;
}

function incidentAt(engine: SimulationEngine, type: string, componentId: string, options: Partial<IncidentInput> = {}) {
  engine.triggerIncident({ type, worldPos: engine.registry.require(componentId).position, componentId, seed: 28, ...options });
}

describe('案場拓撲 / Site topology', () => {
  it('配置完整且編號唯一 / Builds a complete site with unique IDs', () => {
    const engine = new SimulationEngine();
    const { registry, electrical } = engine;
    const counts: Record<ComponentKind, number> = {
      unit: 16, module: 384, string: 32, serviceFloat: 4, combiner: 4, inverter: 2, acTrunk: 2,
      station: 1, mooringLine: 24, seabedAnchor: 16, shoreAnchor: 8,
      lvSwitchgear: 1, transformer: 1, mvSwitchgear: 1, gridTie: 1, scada: 1,
      lightningProtection: 1, cableBridge: 1, weatherStation: 1, buoy: 16, gangway: 1,
    };
    for (const [kind, count] of Object.entries(counts)) expect(registry.ofKind(kind as ComponentKind)).toHaveLength(count);
    expect(registry.size).toBe(Object.values(counts).reduce((total, count) => total + count, 0));
    expect(new Set(Array.from(registry, item => item.id)).size).toBe(registry.size);
    expect(registry.ofKind('seabedAnchor').every(anchor => anchor.position.y === SEABED_Y)).toBe(true);
    expect(registry.ofKind('inverter').every(inverter => inverter.position.z === -26)).toBe(true);
    const stationZ = registry.require('PV-STATION').position.z;
    expect(stationZ).toBeGreaterThanOrEqual(SITE_LAYOUT.stationBounds.minZ);
    expect(stationZ).toBeLessThanOrEqual(SITE_LAYOUT.stationBounds.maxZ);
    for (const unit of registry.ofKind('unit')) {
      expect(Math.abs(unit.position.x) + SITE_LAYOUT.unitWidth / 2).toBeLessThanOrEqual(24);
      expect(Math.abs(unit.position.z) + SITE_LAYOUT.unitLength / 2).toBeLessThanOrEqual(18);
      const panels = registry.ofKind('module').filter(panel => panel.mountedOn === unit.id);
      expect(panels).toHaveLength(24);
      expect(panels.every(panel => panel.tiltDeg === 10 && panel.dcKwp === 0.6)).toBe(true);
    }
    for (const string of registry.ofKind('string')) {
      const panels = electrical.getUpstream(string.id);
      expect(panels).toHaveLength(12);
      expect(panels.every(id => registry.require(id).mountedOn === string.mountedOn)).toBe(true);
    }
    for (const combiner of registry.ofKind('combiner')) {
      expect(electrical.getUpstream(combiner.id)).toHaveLength(8);
      expect(combiner.dcKwp).toBe(57.6);
      expect(registry.get(combiner.mountedOn!)?.kind).toBe('serviceFloat');
    }
    for (const inverter of registry.ofKind('inverter')) {
      expect(electrical.getUpstream(inverter.id)).toHaveLength(2);
      expect(inverter.dcKwp).toBe(115.2);
      expect(inverter.acKw).toBe(100);
    }
    expect(electrical.getUpstream('LV-SWG-01')).toEqual(['AC-TRUNK-01', 'AC-TRUNK-02']);
    expect(electrical.getUpstream('XFMR-01')).toEqual(['LV-SWG-01']);
    expect(electrical.getUpstream('MV-SWG-01')).toEqual(['XFMR-01']);
    expect(electrical.getUpstream('GRID-TIE-01')).toEqual(['MV-SWG-01']);
    const snapshot = engine.getSnapshot();
    expect(snapshot.structuralLinks.filter(link => link.kind === 'coupler')).toHaveLength(24);
    expect(snapshot.structuralLinks.filter(link => link.kind === 'mooring')).toHaveLength(24);
    expect(snapshot.structuralLinks.filter(link => link.kind === 'acTrunk')).toHaveLength(2);
    expect(snapshot.structuralLinks.every(link => registry.get(link.from) && registry.get(link.to))).toBe(true);
    expect(component(snapshot, 'PV-STATION').electricalState).toMatchObject({
      availableDcKwp: 230.4, availableAcKw: 200, status: 'online',
    });
    expect(snapshot.loss).toMatchObject({ unavailableDcKwp: 0, unavailableAcKw: 0, pdBreakdown: [], biEstimate: 0 });
  });

  it('空間查詢跟隨浮台位移 / Spatial queries follow displaced platforms and mooring endpoints', () => {
    const { registry, spatial } = new SimulationEngine();
    const panel = registry.require('MOD-U01-01');
    expect(spatial.findNearest(panel.position)?.id).toBe(panel.id);
    expect(spatial.findNearest(panel.position, item => item.kind === 'unit')?.id).toBe('U01');
    registry.require('U01').transform.offsetX = 5.3;
    registry.require('U01').transform.sinkY = 0.26;
    const moved = registry.getWorldPosition(panel);
    expect(moved.x).toBeCloseTo(panel.position.x + 5.3);
    expect(moved.y).toBeCloseTo(panel.position.y - 0.26);
    expect(spatial.findWithinRadius(moved, 0.05, item => item.kind === 'module').map(item => item.id)).toEqual([panel.id]);
    const mooring = registry.getWorldPath(registry.require('MOOR-01'));
    expect(mooring?.[0]).toEqual(registry.getWorldPosition(registry.require('U01')));
    const mid = { x: (mooring![0].x + mooring![1].x) / 2, y: (mooring![0].y + mooring![1].y) / 2,
      z: (mooring![0].z + mooring![1].z) / 2 };
    expect(spatial.findNearest(mid, item => item.kind === 'mooringLine')?.id).toBe('MOOR-01');
  });
});

describe('事故與損失 / Incidents and loss', () => {
  it('撞擊僅使受影響串列跳脫 / Impact trips only the affected string', () => {
    const engine = new SimulationEngine();
    incidentAt(engine, 'impact', 'MOD-U01-01');
    const snapshot = engine.getSnapshot();
    expect(component(snapshot, 'MOD-U01-01').physicalState).toMatchObject({ shattered: true, hotSpot: true });
    expect(component(snapshot, 'U01').physicalState).toMatchObject({ punctured: true, rackingSqueezed: true });
    expect(snapshot.effects.map(effect => effect.kind)).toEqual(['ripple', 'splash']);
    expect(snapshot.components.filter(item => item.electricalState.status === 'tripped').map(item => item.id)).toEqual(['STR-01']);
    expect(component(snapshot, 'STR-01').physicalState.severity).toBe('intact');
    expect(component(snapshot, 'STR-02').electricalState.status).toBe('online');
    expect(component(snapshot, 'INV-01').electricalState.availableAcKw).toBeCloseTo(93.75);
    expect(component(snapshot, 'INV-02').electricalState).toMatchObject({ availableAcKw: 100, status: 'online' });
    expect(component(snapshot, 'PV-STATION').electricalState.status).toBe('degraded');
    expect(snapshot.loss.unavailableDcKwp).toBe(7.2);
    expect(snapshot.loss.unavailableAcKw).toBeCloseTo(6.25);
    expect(snapshot.loss.pdBreakdown.some(item => item.componentId === 'STR-01')).toBe(false);
  });

  it('風助火勢，保護裝置維持分區供電 / Wind spreads fire while protection isolates affected equipment', () => {
    const engine = new SimulationEngine();
    incidentAt(engine, 'fire', 'MOD-U06-12', { windSpeed: 24, windDirDeg: 90 });
    expect(engine.getSnapshot().effects.map(effect => effect.kind)).toEqual(['flame', 'smoke', 'arc']);
    engine.step(10);
    const snapshot = engine.getSnapshot();
    const burnedPlatforms = new Set(snapshot.components.filter(item =>
      item.kind === 'module' && item.physicalState.severity === 'destroyed').map(item => item.mountedOn));
    expect(burnedPlatforms.size).toBeGreaterThan(1);
    expect(snapshot.components.some(item => item.kind === 'unit' && item.physicalState.melted && item.transform.sinkY > 0)).toBe(true);
    expect(snapshot.causalEvents.map(event => event.code)).toEqual(expect.arrayContaining(['fireSpread', 'floatMelt', 'dcArc']));
    expect(snapshot.loss.unavailableAcKw).toBeLessThan(SITE_RATINGS.acKw);

    engine.reset();
    incidentAt(engine, 'fire', 'CB-01');
    expect(engine.getSnapshot().loss).toMatchObject({ unavailableDcKwp: 57.6, unavailableAcKw: 50 });
    engine.reset();
    incidentAt(engine, 'fire', 'INV-02');
    expect(engine.getSnapshot().loss).toMatchObject({ unavailableDcKwp: 115.2, unavailableAcKw: 100 });
  });

  it('風浪拉斷繫纜與單側交流主幹，碰撞剪斷連接件 / Typhoon snaps moorings and one feeder and shears a coupler', () => {
    const engine = new SimulationEngine();
    incidentAt(engine, 'typhoon', 'U06', { windSpeed: 58, windDirDeg: 90 });
    engine.step(1.5);
    const buildup = engine.getSnapshot();
    expect(buildup.environment.typhoonIntensity).toBeGreaterThan(0);
    expect(buildup.components.some(item => item.kind === 'mooringLine' && item.physicalState.tension > 0.4)).toBe(true);
    engine.step(5);
    const snapshot = engine.getSnapshot();
    expect(snapshot.structuralLinks.some(link => link.kind === 'mooring' && link.snapped && link.peakLoad >= 1.5)).toBe(true);
    expect(snapshot.structuralLinks.some(link => link.kind === 'coupler' && link.snapped)).toBe(true);
    expect(snapshot.components.some(item => item.kind === 'unit' && Math.hypot(item.transform.tiltX, item.transform.tiltZ) > Math.PI / 2)).toBe(true);
    expect(snapshot.causalEvents.map(event => event.code)).toEqual(expect.arrayContaining(['mooringSnap', 'platformFlip', 'platformCollision', 'trunkSnap']));
    expect(component(snapshot, 'AC-TRUNK-01').physicalState.snapped).toBe(true);
    expect(component(snapshot, 'INV-01').electricalState.status).toBe('tripped');
    expect(component(snapshot, 'INV-01').physicalState.severity).toBe('intact');
    expect(component(snapshot, 'AC-TRUNK-02').physicalState.snapped).toBe(false);
    expect(component(snapshot, 'INV-02').electricalState.availableAcKw).toBeGreaterThan(0);
    expect(component(snapshot, 'PV-STATION').electricalState.status).toBe('degraded');
    engine.step(10);
    expect(engine.getSnapshot().environment.typhoonIntensity).toBe(0);
    expect(engine.getSnapshot().causalEvents.filter(event => event.code === 'trunkSnap')).toHaveLength(1);
  });

  it.each(['fire', 'impact', 'typhoon'])('各元件與容量僅計一次 / Counts capacity and damage once for %s', type => {
    const engine = new SimulationEngine();
    incidentAt(engine, type, 'MOD-U06-12', { windSpeed: 57, windDirDeg: 90 });
    engine.step(16);
    const snapshot = engine.getSnapshot();
    const { loss } = snapshot;
    const damaged = snapshot.components.filter(item => item.physicalState.severity !== 'intact');
    const damagedIds = damaged.map(item => item.id);
    const unavailable = snapshot.components.filter(item =>
      item.kind === 'module' && item.electricalState.availableDcKwp === 0);
    expect(loss.physicallyDamagedPanels).toBe(damaged.filter(item => item.kind === 'module').length);
    expect(loss.physicallyDamagedUnits).toBe(damaged.filter(item => item.kind === 'unit').length);
    expect(loss.unavailableDcKwp).toBeCloseTo(unavailable.length * 0.6);
    expect(loss.unavailableDcKwp).toBeGreaterThan(0);
    expect(loss.unavailableDcKwp).toBeLessThanOrEqual(230.4);
    expect(loss.unavailableAcKw).toBe(200 - component(snapshot, 'GRID-TIE-01').electricalState.availableAcKw);
    expect(loss.unavailableAcKw).toBeGreaterThan(0);
    expect(loss.unavailableAcKw).toBeLessThanOrEqual(200);
    expect(loss.pdBreakdown.length).toBeGreaterThan(0);
    expect(new Set(loss.pdBreakdown.map(item => item.componentId)).size).toBe(loss.pdBreakdown.length);
    expect(loss.pdBreakdown.every(item => damagedIds.includes(item.componentId) && item.amountTwd > 0)).toBe(true);
    expect(loss.propertyDamageTwd).toBe(loss.pdBreakdown.reduce((total, entry) => total + entry.amountTwd, 0));
    expect(loss.biEstimate).toBe(loss.unavailableAcKw * CLAIMS_PARAMETERS.dailyPeakSunHours
      * CLAIMS_PARAMETERS.feedInTariffTwdPerKwh * loss.estimatedRepairDays);
    expect(snapshot.causalEvents.every(event => event.zh.length && event.en.length)).toBe(true);
  });

  it('同一模組與上層設備的跳脫損失取聯集 / Unions overlapping module and upstream outages', () => {
    const engine = new SimulationEngine();
    incidentAt(engine, 'impact', 'MOD-U01-01');
    incidentAt(engine, 'fire', 'CB-01');
    expect(engine.getSnapshot().loss).toMatchObject({ unavailableDcKwp: 57.6, unavailableAcKw: 50 });
    engine.electrical.trip('GRID-TIE-01', 'protection');
    engine.step();
    expect(engine.getSnapshot().loss).toMatchObject({ unavailableDcKwp: 230.4, unavailableAcKw: 200 });
    expect(engine.getSnapshot().loss.pdBreakdown.some(item => item.componentId === 'GRID-TIE-01')).toBe(false);
  });
});

describe('固定時間步與延伸功能 / Fixed timestep and extension', () => {
  it('重播同一時間軸產生相同快照與因果事件 / Replays the recorded timeline across different frame sizes', () => {
    const engine = new SimulationEngine(194);
    incidentAt(engine, 'fire', 'MOD-U05-03', { windSpeed: 15, windDirDeg: 90, seed: 42 });
    engine.step(1.5);
    incidentAt(engine, 'impact', 'MOD-U14-01', { seed: 87 });
    engine.step(1);
    incidentAt(engine, 'typhoon', 'U11', { seed: 8 });
    engine.step(12);
    const original = engine.getSnapshot();
    engine.replay();
    expect(engine.getSnapshot().tick).toBe(0);
    for (let index = 0; index < 14.5 * 60; index++) engine.step(1 / 60);
    expect(engine.getSnapshot()).toEqual(original);
    expect(original.causalEvents.find(event => event.incidentType === 'typhoon')?.tick).toBe(75);
  });

  it('暫停時保留不足一步的時間，快照可獨立修改 / Preserves partial ticks during pause and returns detached snapshots', () => {
    const engine = new SimulationEngine();
    incidentAt(engine, 'impact', 'MOD-U01-01');
    engine.step(FIXED_TIMESTEP / 2);
    engine.pause();
    engine.step(2);
    const paused = engine.getSnapshot();
    expect(paused).toMatchObject({ paused: true, tick: 0 });
    paused.effects[0].strength = 99;
    paused.causalEvents[0].componentIds.length = 0;
    component(paused, 'U01').physicalState.severity = 'intact';
    engine.resume();
    engine.step(FIXED_TIMESTEP / 2);
    const resumed = engine.getSnapshot();
    expect(resumed).toMatchObject({ paused: false, tick: 1 });
    expect(resumed.effects[0].strength).toBe(1);
    expect(resumed.causalEvents[0].componentIds).toContain('U01');
    expect(component(resumed, 'U01').physicalState.severity).toBe('major');
  });

  it('同一步的事故依序讀取最新電氣狀態 / Replays same-tick incidents against current electrical state', () => {
    const engine = new SimulationEngine();
    engine.registerIncidentHandler({
      type: 'feederCheck',
      start(context) {
        const exportKw = context.registry.require('GRID-TIE-01').electricalState.availableAcKw;
        context.emit('exportRead', { zh: `併網功率 ${exportKw} kW`, en: `Grid export ${exportKw} kW` });
      },
    });
    engine.step(1);
    incidentAt(engine, 'impact', 'MOD-U01-01');
    incidentAt(engine, 'feederCheck', 'GRID-TIE-01');
    const original = engine.getSnapshot();
    expect(original.causalEvents.at(-1)?.en).toBe('Grid export 193.75 kW');
    engine.replay();
    engine.step(1);
    expect(engine.getSnapshot()).toEqual(original);
  });

  it('連續二十次重設均無殘留狀態 / Clears all state across twenty simulation cycles', () => {
    const engine = new SimulationEngine();
    const clean = engine.getSnapshot();
    const types = ['fire', 'typhoon', 'impact'];
    for (let cycle = 0; cycle < 20; cycle++) {
      incidentAt(engine, types[cycle % types.length], 'MOD-U06-12', { seed: cycle });
      engine.step(6.12);
      expect(engine.getSnapshot().causalEvents.length).toBeGreaterThan(0);
      engine.reset();
      expect(engine.getSnapshot()).toEqual(clean);
    }
    engine.replay();
    expect(engine.getSnapshot()).toEqual(clean);
  });

  it('可註冊、執行及重播自訂事故 / Registers, runs, and replays a custom incident handler', () => {
    const engine = new SimulationEngine();
    engine.registerIncidentHandler({
      type: 'phase2Example',
      start(context, input) {
        context.emit('customStarted', { zh: '自訂事故已啟動。', en: 'The custom incident has started.' });
        return {
          step(tickContext, elapsed) {
            if (elapsed < FIXED_TIMESTEP * 2) return;
            const panel = tickContext.registry.require(input.componentId!);
            panel.transform.offsetZ = tickContext.rng.next();
            tickContext.registry.damage(panel.id, 'destroyed', { shattered: true });
            tickContext.trip(panel.downstreamId!, 'protection', {
              zh: '自訂事故觸發串列保護。',
              en: 'The custom incident triggers string protection.',
            }, [panel.id]);
            return 'complete';
          },
        };
      },
    });
    incidentAt(engine, 'phase2Example', 'MOD-U01-01');
    engine.step(0.1);
    const recorded = engine.getSnapshot();
    expect(recorded.activeIncidentIds).toEqual([]);
    expect(recorded.causalEvents.map(event => event.incidentType)).toEqual(['phase2Example', 'phase2Example']);
    expect(recorded.loss.unavailableDcKwp).toBe(7.2);
    engine.replay();
    engine.step(0.1);
    expect(engine.getSnapshot()).toEqual(recorded);
    engine.reset();
    expect(() => incidentAt(engine, 'phase2Example', 'MOD-U01-01')).not.toThrow();
  });

  it('Mulberry32 可重設或更換種子 / Mulberry32 resets and accepts a new seed', () => {
    const rng = new Mulberry32(123);
    const initial = Array.from({ length: 4 }, () => rng.next());
    expect(initial[0]).toBe(0.7872516233474016);
    rng.reset();
    expect(Array.from({ length: 4 }, () => rng.next())).toEqual(initial);
    rng.reset(321);
    expect(rng.next()).toBe(new Mulberry32(321).next());
  });
});

describe('程序化繪圖資源 / Procedural render assets', () => {
  it('無 DOM 時安全略過畫布及環境光貼圖 / Guards Canvas2D and PMREM generation in Node', () => {
    expect(createPbrTextures('pvSilicon')).toBeNull();
    expect(createReservoirIBL()).toBeNull();
  });

  it('以快照更新風浪、漣漪與水下透明度 / Updates water uniforms from simulation state', () => {
    const engine = new SimulationEngine();
    const material = createWaterMaterial();
    incidentAt(engine, 'impact', 'MOD-U01-01');
    incidentAt(engine, 'typhoon', 'U06', { windSpeed: 55, windDirDeg: 90 });
    engine.step(1);
    const snapshot = engine.getSnapshot();
    updateWaterMaterial(material, snapshot, 0.5);
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.uniforms.uTime.value).toBe(snapshot.time);
    expect(material.uniforms.uWindSpeed.value).toBe(55);
    expect(material.uniforms.uWindDirection.value.x).toBeCloseTo(1);
    expect(material.uniforms.uTyphoonIntensity.value).toBeGreaterThan(0);
    expect(material.uniforms.uXrayMode.value).toBe(0.5);
    expect(material.uniforms.uRipples.value).toHaveLength(MAX_WATER_RIPPLES);
    expect(material.uniforms.uRipples.value[0].w).toBe(1);
    engine.step(5);
    updateWaterMaterial(material, engine.getSnapshot(), 2);
    expect(material.uniforms.uRipples.value[0].w).toBe(0);
    expect(material.uniforms.uRippleDurations.value[0]).toBe(0);
    expect(material.uniforms.uXrayMode.value).toBe(1);
    material.dispose();
  });
});
