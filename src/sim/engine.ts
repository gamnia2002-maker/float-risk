import { DEFAULT_SEED, FIXED_TIMESTEP, INSULATION_SCENARIO } from './config';
import { ElectricalGraph } from './electricalGraph';
import {
  CORE_INCIDENT_HANDLERS, type ActiveIncident, type IncidentContext, type IncidentHandler,
  type IncidentInput, type ResolvedIncident,
} from './incidents';
import { ComponentRegistry } from './registry';
import { SpatialIndex } from './spatialIndex';
import { StructuralGraph, type StructuralLink } from './structuralGraph';
import {
  Mulberry32, type CausalEvent, type ComponentSnapshot, type EffectEmitter, type EnvironmentState,
  type InsulationSample, type InsulationTelemetry, type LossSummary,
} from './types';

interface RecordedIncident {
  id: number;
  tick: number;
  input: Readonly<ResolvedIncident>;
}

interface RunningIncident {
  record: RecordedIncident;
  active: ActiveIncident;
  rng: Mulberry32;
}

export interface SimulationSnapshot {
  tick: number;
  time: number;
  paused: boolean;
  components: ComponentSnapshot[];
  structuralLinks: StructuralLink[];
  electricalEdges: ReturnType<ElectricalGraph['snapshot']>;
  environment: EnvironmentState;
  effects: EffectEmitter[];
  causalEvents: CausalEvent[];
  loss: LossSummary;
  insulationTelemetry: InsulationTelemetry;
  activeIncidentIds: number[];
}

interface InsulationSeries {
  componentId: string;
  risoMohm: number;
  trend: InsulationSample[];
}

const CALM: EnvironmentState = { windSpeed: 0, windDirDeg: 0, typhoonIntensity: 0 };
const DEFAULT_WIND: Readonly<Record<string, number>> = { fire: 6, impact: 0, typhoon: 52, partialSinking: 0, waterIngress: 0 };

export class SimulationEngine {
  readonly registry = new ComponentRegistry();
  readonly spatial = new SpatialIndex(this.registry);
  readonly structural = new StructuralGraph(this.registry);
  readonly electrical = new ElectricalGraph(this.registry);

  private readonly handlers = new Map<string, IncidentHandler>();
  private readonly wind = new Map<number, EnvironmentState>();
  private readonly insulation = new Map<number, InsulationSeries>();
  private readonly recording: RecordedIncident[] = [];
  private pending: RecordedIncident[] = [];
  private active: RunningIncident[] = [];
  private effects: EffectEmitter[] = [];
  private causalEvents: CausalEvent[] = [];
  private tick = 0;
  private accumulatedTicks = 0;
  private paused = false;
  private nextEffectId = 1;

  constructor(private seed = DEFAULT_SEED) {
    for (const handler of CORE_INCIDENT_HANDLERS) this.registerIncidentHandler(handler);
  }

  registerIncidentHandler(handler: IncidentHandler): void {
    if (!handler.type || this.handlers.has(handler.type)) {
      throw new Error(`事故類型無效或重複 / Invalid or duplicate incident type: ${handler.type}`);
    }
    this.handlers.set(handler.type, handler);
  }

  triggerIncident(input: IncidentInput): number {
    if (!this.handlers.has(input.type)) throw new Error(`未知事故類型 / Unknown incident type: ${input.type}`);
    if (![input.worldPos.x, input.worldPos.y, input.worldPos.z].every(Number.isFinite)) {
      throw new RangeError('事故座標必須為有限數值 / Incident coordinates must be finite');
    }
    const defaultWind = Object.hasOwn(DEFAULT_WIND, input.type) ? DEFAULT_WIND[input.type] : 0;
    const speed = input.windSpeed ?? defaultWind;
    const direction = input.windDirDeg ?? (input.type === 'typhoon' ? 90 : 0);
    const id = this.recording.length + 1;
    const seed = input.seed ?? (this.seed ^ Math.imul(id, 0x9e3779b9));
    if (![seed, speed, direction].every(Number.isFinite) || speed < 0) {
      throw new RangeError('種子、風速或風向無效 / Invalid seed, wind speed, or wind direction');
    }
    const record: RecordedIncident = {
      id,
      tick: this.tick,
      input: Object.freeze({
        ...input, worldPos: Object.freeze({ ...input.worldPos }), seed: seed >>> 0,
        windSpeed: speed, windDirDeg: ((direction % 360) + 360) % 360,
      }),
    };
    this.recording.push(record);
    this.start(record);
    this.electrical.recalculate();
    return record.id;
  }

  step(dt = FIXED_TIMESTEP): void {
    const frameTicks = dt / FIXED_TIMESTEP;
    if (!Number.isFinite(frameTicks) || frameTicks < 0) throw new RangeError('時間增量無效 / Invalid time step');
    if (this.paused) return;
    this.accumulatedTicks += frameTicks;
    while (this.accumulatedTicks >= 1 - 1e-9) {
      this.accumulatedTicks = Math.max(0, this.accumulatedTicks - 1);
      this.tick++;
      this.registry.clearMotion();
      this.active = this.active.filter(({ record, active, rng }) => {
        const elapsed = (this.tick - record.tick) * FIXED_TIMESTEP;
        if (active.step(this.context(record, rng), elapsed) !== 'complete') return true;
        this.wind.delete(record.id);
        return false;
      });
      const time = this.tick * FIXED_TIMESTEP;
      this.effects = this.effects.filter(effect => time < effect.startedAt + effect.duration);
      this.electrical.recalculate();
      this.startPending();
    }
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  /** 從第零步重播既有事故。呼叫 step 推進重播時間。 */
  replay(): void {
    this.clearState();
    this.pending = [...this.recording].sort((a, b) => a.tick - b.tick || a.id - b.id);
    this.startPending();
  }

  reset(seed = this.seed): void {
    this.seed = seed;
    this.recording.length = 0;
    this.clearState();
  }

  getSnapshot(): SimulationSnapshot {
    return {
      tick: this.tick,
      time: this.tick * FIXED_TIMESTEP,
      paused: this.paused,
      components: this.registry.snapshot(),
      structuralLinks: this.structural.snapshot(),
      electricalEdges: this.electrical.snapshot(),
      environment: { ...this.getEnvironment() },
      effects: this.effects.map(effect => {
        const component = effect.componentId && this.registry.get(effect.componentId);
        const worldPos = component ? this.registry.getWorldPosition(component) : { ...effect.worldPos };
        return { ...effect, worldPos };
      }),
      causalEvents: this.causalEvents.map(event => ({ ...event, componentIds: [...event.componentIds] })),
      loss: this.electrical.getLossSummary(),
      insulationTelemetry: this.getInsulationTelemetry(),
      activeIncidentIds: this.active.map(incident => incident.record.id),
    };
  }

  private startPending(): void {
    while (this.pending[0]?.tick === this.tick) {
      this.start(this.pending.shift()!);
      this.electrical.recalculate();
    }
  }

  private clearState(): void {
    this.tick = 0;
    this.accumulatedTicks = 0;
    this.paused = false;
    this.active = [];
    this.pending = [];
    this.causalEvents = [];
    this.effects = [];
    this.nextEffectId = 1;
    this.wind.clear();
    this.insulation.clear();
    this.registry.reset();
    this.structural.reset();
    this.electrical.recalculate();
  }

  private start(record: RecordedIncident): void {
    const handler = this.handlers.get(record.input.type)!;
    const rng = new Mulberry32(record.input.seed);
    const active = handler.start(this.context(record, rng), record.input);
    if (active) this.active.push({ record, active, rng });
    else this.wind.delete(record.id);
  }

  private context(record: RecordedIncident, rng: Mulberry32): IncidentContext {
    const time = this.tick * FIXED_TIMESTEP;
    const emit: IncidentContext['emit'] = (code, text, componentIds = []) => {
      this.causalEvents.push({
        ...text, code, id: this.causalEvents.length + 1, incidentId: record.id,
        incidentType: record.input.type, tick: this.tick, time, componentIds: [...componentIds],
      });
    };
    return {
      registry: this.registry, spatial: this.spatial, structural: this.structural, electrical: this.electrical,
      rng, time, dt: FIXED_TIMESTEP, emit,
      effect: (kind, worldPos, duration, strength, componentId) => {
        this.effects.push({ id: this.nextEffectId++, kind, worldPos: { ...worldPos }, startedAt: time, duration, strength, componentId });
      },
      trip: (id, reason, text, causes = []) => {
        if (!this.electrical.trip(id, reason)) return false;
        emit(reason, text, [...causes, id]);
        return true;
      },
      setEnvironment: environment => this.wind.set(record.id, { ...environment }),
      recordInsulation: (componentId, risoMohm, sample) => {
        const series = this.insulation.get(record.id) ?? { componentId, risoMohm, trend: [] };
        series.risoMohm = risoMohm;
        if (sample) series.trend.push({ time, risoMohm });
        this.insulation.set(record.id, series);
      },
    };
  }

  /** 多起絕緣事故同時存在時，呈現電阻最低的一路。 */
  private getInsulationTelemetry(): InsulationTelemetry {
    let worst: InsulationSeries | undefined;
    for (const series of this.insulation.values()) {
      if (!worst || series.risoMohm < worst.risoMohm) worst = series;
    }
    return {
      currentRisoMohm: worst?.risoMohm ?? INSULATION_SCENARIO.baselineRisoMohm,
      thresholdMohm: INSULATION_SCENARIO.thresholdMohm,
      thresholdLabel: { ...INSULATION_SCENARIO.thresholdLabel },
      trend: worst?.trend.map(sample => ({ ...sample })) ?? [],
      alertActive: worst !== undefined && worst.risoMohm <= INSULATION_SCENARIO.warningRisoMohm,
      affectedComponentId: worst?.componentId ?? null,
    };
  }

  private getEnvironment(): EnvironmentState {
    let strongest = CALM;
    for (const environment of this.wind.values()) {
      if (environment.typhoonIntensity > strongest.typhoonIntensity
        || (environment.typhoonIntensity === strongest.typhoonIntensity && environment.windSpeed >= strongest.windSpeed)) {
        strongest = environment;
      }
    }
    return strongest;
  }
}
