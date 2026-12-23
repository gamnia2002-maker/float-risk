import { fireHandler } from './fire';
import { impactHandler } from './impact';
import { partialSinkingHandler } from './partialSinking';
import { typhoonHandler } from './typhoon';
import { waterIngressHandler } from './waterIngress';

export const CORE_INCIDENT_HANDLERS = [
  fireHandler, impactHandler, typhoonHandler, partialSinkingHandler, waterIngressHandler,
] as const;

export { fireHandler, impactHandler, typhoonHandler, partialSinkingHandler, waterIngressHandler };
export type { ActiveIncident, IncidentContext, IncidentHandler, IncidentInput, ResolvedIncident } from './types';
