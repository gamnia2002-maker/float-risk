import { fireHandler } from './fire';
import { impactHandler } from './impact';
import { typhoonHandler } from './typhoon';

export const CORE_INCIDENT_HANDLERS = [fireHandler, impactHandler, typhoonHandler] as const;

export { fireHandler, impactHandler, typhoonHandler };
export type { ActiveIncident, IncidentContext, IncidentHandler, IncidentInput, ResolvedIncident } from './types';
