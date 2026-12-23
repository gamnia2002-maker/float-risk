import { distanceSquared } from '../types';
import { targetUnit, windVector, type IncidentHandler } from './types';

export const typhoonHandler: IncidentHandler = {
  type: 'typhoon',
  start(context, input) {
    const { registry, structural, rng } = context;
    const origin = targetUnit(context, input);
    const wind = windVector(input.windDirDeg);
    const stormStrength = Math.min(1.35, input.windSpeed / 52);
    const released = new Set<string>();
    const flipped = new Set<string>();
    const candidates = registry.ofKind('unit').map(unit => ({
      id: unit.id,
      phase: rng.next() * Math.PI * 2,
      exposure: Math.exp(-distanceSquared(unit.position, origin.position) / 320),
    }));
    const exposureById = new Map(candidates.map(unit => [unit.id, unit.exposure]));
    const lines = registry.ofKind('mooringLine').map(line => line.id);
    const explicit = input.componentId ? registry.get(input.componentId) : undefined;
    const inverter = explicit?.kind === 'inverter' ? explicit : registry.ofKind('inverter').reduce((closest, candidate) => {
      if (candidate.downstreamId === explicit?.id) return candidate;
      if (closest.downstreamId === explicit?.id) return closest;
      const x = explicit?.position.x ?? input.worldPos.x;
      return Math.abs(candidate.position.x - x) < Math.abs(closest.position.x - x) ? candidate : closest;
    });
    const trunk = inverter.downstreamId!;
    context.setEnvironment({ windSpeed: input.windSpeed, windDirDeg: input.windDirDeg, typhoonIntensity: 0 });
    context.emit('typhoonSurge', {
      zh: '颱風風浪使浮台搖擺，繫纜張力逐步升高。',
      en: 'Typhoon wind and waves rock the platforms and increase mooring tension.',
    }, [origin.id]);

    return {
      step(ctx, elapsed) {
        const envelope = Math.min(1, elapsed / 2.5, Math.max(0, (12 - elapsed) / 4));
        const intensity = stormStrength * envelope;
        ctx.setEnvironment({ windSpeed: input.windSpeed, windDirDeg: input.windDirDeg, typhoonIntensity: Math.min(1, intensity) });

        for (const candidate of candidates) {
          const gust = intensity * (0.22 + candidate.exposure * 0.78);
          const phase = elapsed * 4.6 + candidate.phase;
          const rocking = Math.sin(phase) * gust;
          const unit = registry.require(candidate.id);
          registry.addMotion(candidate.id, {
            upliftY: rocking * 0.43,
            tiltX: rocking * (0.22 + Math.abs(wind.z) * 0.28),
            tiltZ: Math.cos(phase) * gust * (0.14 + Math.abs(wind.x) * 0.25),
            offsetX: wind.x * gust * 0.82,
            offsetZ: wind.z * gust * 0.82,
          });
          if (elapsed < 3 || !released.has(unit.id) || flipped.has(unit.id) || gust < 0.72) continue;
          flipped.add(unit.id);
          const offset = 2.9 + rng.next() * 0.65;
          unit.transform.offsetX += wind.x * offset;
          unit.transform.offsetZ += wind.z * offset;
          unit.transform.upliftY += 0.8;
          unit.transform.tiltX -= wind.z * 1.88;
          unit.transform.tiltZ += wind.x * 1.88;
          unit.transform.rotY += (rng.next() - 0.5) * 0.85;
          registry.damage(unit.id, 'destroyed', { rackingSqueezed: true });
          ctx.emit('platformFlip', {
            zh: '失去繫纜約束的浮台被風浪抬升，翻覆並漂移。',
            en: 'A platform loses mooring restraint, lifts, flips, and drifts.',
          }, [unit.id]);

          const downwind = structural.getNeighbors(unit.id, true).map(id => {
            const neighbor = registry.require(id);
            return {
              id,
              alignment: ((neighbor.position.x - unit.position.x) * wind.x
                + (neighbor.position.z - unit.position.z) * wind.z)
                / Math.sqrt(distanceSquared(neighbor.position, unit.position)),
            };
          }).sort((a, b) => b.alignment - a.alignment)[0];
          if (downwind && downwind.alignment * offset >= 2.4) {
            const transfer = structural.transferCollisionImpulse(unit.id, downwind.id, gust * 1.65);
            if (transfer) {
              ctx.emit('platformCollision', {
                zh: '漂移浮台撞上鄰近浮台，衝擊傳入支架。',
                en: 'The drifting platform strikes its neighbor and transfers impulse into the racking.',
              }, [unit.id, downwind.id]);
              if (transfer.sheared) ctx.emit('couplerShear', {
                zh: '碰撞衝擊造成浮台連接件剪斷。',
                en: 'Collision impulse shears the platform coupler.',
              }, [unit.id, downwind.id]);
            }
          }
          const attached = registry.ofKind('module').filter(panel => panel.mountedOn === unit.id);
          const panel = attached[Math.floor(rng.next() * attached.length)];
          if (panel?.downstreamId) {
            registry.damage(panel.id, 'destroyed', { shattered: true });
            panel.transform.upliftY += 0.35;
            panel.transform.offsetX += wind.x * 0.9;
            panel.transform.offsetZ += wind.z * 0.9;
            ctx.trip(panel.downstreamId, 'groundFault', {
              zh: '翻覆浮台上的模組破損，所屬直流串列跳脫。',
              en: 'A module breaks on the overturned platform and its DC string trips.',
            }, [unit.id, panel.id]);
          }
        }

        for (const id of lines) {
          const line = registry.require(id);
          const unitId = line.unitId!;
          const exposure = exposureById.get(unitId) ?? 0;
          const waveLoad = intensity * (0.35 + exposure * 1.52) * (0.88 + 0.12 * Math.sin(elapsed * 4.6) ** 2);
          if (structural.updateMooringTension(id, waveLoad, ctx.dt).newlySnapped) {
            released.add(unitId);
            ctx.emit('mooringSnap', {
              zh: '繫纜張力超過承載上限，繫纜斷裂。',
              en: 'Mooring tension exceeds its limit and the line snaps.',
            }, [id, unitId, line.anchorId!]);
          }
        }

        const feederLoad = elapsed < 4 ? 0 : intensity * 1.66 + flipped.size * 0.035;
        if (structural.updateTrunkLoad(trunk, feederLoad)) {
          ctx.emit('trunkSnap', {
            zh: '交流主幹電纜受拉過載而斷裂。',
            en: 'The AC trunk cable snaps under excessive mechanical load.',
          }, [trunk, inverter.id]);
          ctx.trip(trunk, 'overload', {
            zh: '交流主幹線路的保護裝置跳脫。',
            en: 'Protection isolates the damaged AC trunk.',
          }, [inverter.id]);
          ctx.trip(inverter.id, 'protection', {
            zh: '斷裂主幹所連接的變流器停止併網送電。',
            en: 'The inverter connected to the severed trunk stops exporting power.',
          }, [trunk]);
        }

        if (elapsed >= 14) return 'complete';
      },
    };
  },
};
