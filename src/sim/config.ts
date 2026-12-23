import type { ComponentDefinition, Vec3 } from './types';

export const FIXED_TIMESTEP = 1 / 30;
export const DEFAULT_SEED = 2026;
export const WATER_Y = 0;
export const SEABED_Y = -6.5;

export const SITE_LAYOUT = {
  unitRows: 4,
  unitColumns: 4,
  unitWidth: 9.2,
  unitLength: 7.2,
  maintenanceGap: 2.4,
  moduleRows: 4,
  moduleColumns: 6,
  moduleWidth: 1.13,
  moduleLength: 1.72,
  moduleTiltDeg: 10,
  stationBounds: { minZ: -48, maxZ: -38 },
} as const;

export const SITE_RATINGS = {
  moduleKwp: 0.6,
  stringKwp: 7.2,
  combinerKwp: 57.6,
  inverterDcKwp: 115.2,
  inverterAcKw: 100,
  dcKwp: 230.4,
  acKw: 200,
} as const;

export const CLAIMS_PARAMETERS = {
  label: { zh: '示範假設參數', en: 'Illustrative assumptions' },
  currency: 'TWD',
  replacementCostTwd: {
    module: 6_500,
    unit: 260_000,
    combiner: 72_000,
    inverter: 495_000,
    acTrunk: 185_000,
    mooringLine: 38_000,
  },
  costFractionBySeverity: { minor: 0.25, major: 0.65, destroyed: 1 },
  feedInTariffTwdPerKwh: 4.1,
  dailyPeakSunHours: 3.7,
  restorationDaysBySeverity: { intact: 1, minor: 3, major: 14, destroyed: 30 },
  /** 有待檢資產時，定位、乾燥與複測所需的示範工期下限。 */
  inspectionDays: 7,
  inspectionBaseTwd: 30_000,
  inspectionPerModuleTwd: 350,
  performanceRatio: 0.8,
  pdDeductibleTwd: 50_000,
  biWaitingPeriodDays: 3,
} as const;

/** 僅為情境模擬設定，並非通用產業標準或任何設備的保護定值。 */
export const INSULATION_SCENARIO = {
  baselineRisoMohm: 50,
  warningRisoMohm: 10,
  thresholdMohm: 1,
  floorRisoMohm: 0.05,
  decaySeconds: 1.6,
  sampleSeconds: 0.5,
  thresholdLabel: { zh: '情境模擬門檻', en: 'Scenario simulation threshold' },
} as const;

export const numberedId = (prefix: string, number: number): string =>
  `${prefix}-${String(number).padStart(2, '0')}`;

export const unitId = (index: number): string => `U${String(index + 1).padStart(2, '0')}`;

const pos = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

function buildSite(): readonly ComponentDefinition[] {
  const components: ComponentDefinition[] = [];
  const units: ComponentDefinition[] = [];
  const {
    unitRows, unitColumns, unitWidth, unitLength, maintenanceGap,
    moduleRows, moduleColumns, moduleTiltDeg,
  } = SITE_LAYOUT;

  for (let row = 0; row < unitRows; row++) {
    for (let col = 0; col < unitColumns; col++) {
      const index = row * unitColumns + col;
      const id = unitId(index);
      const x = (col - (unitColumns - 1) / 2) * (unitWidth + maintenanceGap);
      const z = (row - (unitRows - 1) / 2) * (unitLength + maintenanceGap);
      const quadrant = Math.floor(row / 2) * 2 + Math.floor(col / 2);
      const unit: ComponentDefinition = {
        id, kind: 'unit', position: pos(x, 0.12, z),
        radius: Math.hypot(unitWidth, unitLength) / 2,
        boundsMeters: { width: unitWidth, length: unitLength },
      };
      units.push(unit);
      components.push(unit);
      for (let half = 0; half < 2; half++) {
        components.push({
          id: numberedId('STR', index * 2 + half + 1), kind: 'string',
          position: pos(x, 0.28, z + (half === 0 ? -1.8 : 1.8)), radius: 0.28,
          mountedOn: id, dcKwp: SITE_RATINGS.stringKwp,
          downstreamId: numberedId('CB', quadrant + 1),
        });
      }
      for (let moduleRow = 0; moduleRow < moduleRows; moduleRow++) {
        for (let moduleCol = 0; moduleCol < moduleColumns; moduleCol++) {
          components.push({
            id: numberedId(`MOD-${id}`, moduleRow * moduleColumns + moduleCol + 1),
            kind: 'module',
            position: pos(x + (moduleCol - 2.5) * 1.38, 0.57, z + (moduleRow - 1.5) * 1.75),
            radius: Math.hypot(SITE_LAYOUT.moduleWidth, SITE_LAYOUT.moduleLength) / 2,
            boundsMeters: { width: SITE_LAYOUT.moduleWidth, length: SITE_LAYOUT.moduleLength },
            tiltDeg: moduleTiltDeg, mountedOn: id, dcKwp: SITE_RATINGS.moduleKwp,
            downstreamId: numberedId('STR', index * 2 + Math.floor(moduleRow / 2) + 1),
          });
        }
      }
    }
  }

  for (let index = 0; index < 4; index++) {
    const x = index % 2 === 0 ? -11.6 : 11.6;
    const z = index < 2 ? -9.6 : 9.6;
    const support = numberedId('SVC-FLOAT', index + 1);
    components.push({
      id: support, kind: 'serviceFloat', position: pos(x, 0.12, z),
      radius: 1.28, boundsMeters: { width: 1.8, length: 1.8 },
    }, {
      id: numberedId('CB', index + 1), kind: 'combiner', position: pos(x, 0.75, z),
      radius: 0.6, boundsMeters: { width: 0.82, length: 0.55 }, mountedOn: support,
      dcKwp: SITE_RATINGS.combinerKwp, downstreamId: numberedId('INV', index % 2 + 1),
    });
  }

  for (let index = 0; index < 2; index++) {
    const x = index === 0 ? -11.6 : 11.6;
    const trunkId = numberedId('AC-TRUNK', index + 1);
    components.push({
      id: numberedId('INV', index + 1), kind: 'inverter', position: pos(x, 0.55, -26),
      radius: 2.7, boundsMeters: { width: 4.5, length: 3 },
      dcKwp: SITE_RATINGS.inverterDcKwp, acKw: SITE_RATINGS.inverterAcKw, downstreamId: trunkId,
    }, {
      id: trunkId, kind: 'acTrunk', position: pos(x, 0.23, -29), radius: 0.35,
      acKw: SITE_RATINGS.inverterAcKw, downstreamId: 'LV-SWG-01',
      path: [pos(x, 0.55, -26), pos(x, 0.23, -32), pos(index === 0 ? -0.45 : 0.45, 0.23, -32),
        pos(index === 0 ? -0.45 : 0.45, 0.23, -38), pos(-3, 1.3, -41)],
    });
  }
  components.push(
    {
      id: 'CABLE-BRIDGE-01', kind: 'cableBridge', position: pos(0, 0.14, -32), radius: 12,
      path: [pos(-11.6, 0.14, -26), pos(-11.6, 0.14, -32), pos(11.6, 0.14, -32),
        pos(11.6, 0.14, -26), pos(11.6, 0.14, -32), pos(0, 0.14, -32), pos(0, 0.14, -38)],
    },
    {
      id: 'PV-STATION', kind: 'station', position: pos(0, 1.1, -43), radius: 7.9,
      boundsMeters: { width: 12, length: 10 }, dcKwp: SITE_RATINGS.dcKwp, acKw: SITE_RATINGS.acKw,
    },
    { id: 'LV-SWG-01', kind: 'lvSwitchgear', position: pos(-3, 1.3, -41), radius: 0.9, downstreamId: 'XFMR-01' },
    { id: 'XFMR-01', kind: 'transformer', position: pos(-0.5, 1.3, -42.5), radius: 1.1, downstreamId: 'MV-SWG-01' },
    { id: 'MV-SWG-01', kind: 'mvSwitchgear', position: pos(2.2, 1.3, -43.5), radius: 0.9, downstreamId: 'GRID-TIE-01' },
    { id: 'GRID-TIE-01', kind: 'gridTie', position: pos(4, 1.5, -46), radius: 0.8, acKw: SITE_RATINGS.acKw },
    { id: 'SCADA-01', kind: 'scada', position: pos(-3, 1.3, -45), radius: 0.7 },
    { id: 'LIGHTNING-01', kind: 'lightningProtection', position: pos(-4.8, 3.5, -46), radius: 0.34 },
    { id: 'WX-01', kind: 'weatherStation', position: pos(23.5, 2.8, -21), radius: 0.55 },
    {
      id: 'GANGWAY-01', kind: 'gangway', position: pos(19.5, 0.65, -29), radius: 9.1,
      path: [pos(19.5, 0.24, -20), pos(19.5, 1.1, -38)],
    },
  );

  function addMooring(index: number, unit: ComponentDefinition, anchor: ComponentDefinition): void {
    const a = unit.position;
    const b = anchor.position;
    components.push(anchor, {
      id: numberedId('MOOR', index), kind: 'mooringLine',
      position: pos((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), radius: 0.22,
      unitId: unit.id, anchorId: anchor.id, path: [a, b],
    });
  }

  units.forEach((unit, index) => {
    const { x, z } = unit.position;
    addMooring(index + 1, unit, {
      id: numberedId('ANCHOR', index + 1), kind: 'seabedAnchor',
      position: pos(x + Math.sign(x) * 3.8, SEABED_Y, z + Math.sign(z) * 4.2), radius: 1.05,
    });
  });
  units.slice(0, 8).forEach((unit, index) => {
    addMooring(index + 17, unit, {
      id: numberedId('SHORE-ANC', index + 1), kind: 'shoreAnchor',
      position: pos(unit.position.x + (index < 4 ? -1.35 : 1.35), 0.85, -35.8), radius: 0.75,
    });
  });
  for (let index = 0; index < 16; index++) {
    const angle = index * (Math.PI / 8);
    components.push({
      id: numberedId('BUOY', index + 1), kind: 'buoy',
      position: pos(26.5 * Math.cos(angle), 0.22, 23 * Math.sin(angle)), radius: 0.43,
    });
  }
  return components;
}

export const SITE_COMPONENTS = buildSite();
