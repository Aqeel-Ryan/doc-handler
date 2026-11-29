import type { Declared } from '@marsa/kernel';

/**
 * Every scheduled job of the worker and the module it belongs to (or Core, which every company has). apps/worker/test/job-modules.unit.test.ts fails if a
 * job exists that is not listed here, and checks that a job listed under a module only runs for companies that have it. A licence stops a module's jobs; it
 * never stops Core.
 */
export const JOB_MODULES: Record<string, Declared> = {
  // passes over every company (apps/worker/src/sales.ts, notices.ts)
  compareDueEverywhere: 'sales', chaseEverywhere: 'sales', quotesEverywhere: 'sales',
  operationsEverywhere: 'ops_docs', followupsEverywhere: 'ops_docs', docDeadlinesEverywhere: 'ops_docs',
  customsEverywhere: 'customs', customsClearanceEverywhere: 'customs',
  jobClocksEverywhere: 'core', // free-time clocks: the job record is shared, so every company's people are told
  transportEverywhere: 'transport',
  accountsEverywhere: 'accounts', supplierInvoicesEverywhere: 'accounts',
  checkTransshipmentsEverywhere: 'ops_docs', // in @marsa/module-tracking; it skips companies without the module
  // the data hub: the job record is Core, and each push inside it is gated by the module it belongs to (hub/outbound.ts GROUP_MODULE)
  tmsEverywhere: 'core',
  escalateLateEverywhere: 'core', sanctionsEverywhere: 'core', configEverywhere: 'core', noticesEverywhere: 'core',
};

/** The timers started in apps/worker/src/main.ts, by the name of the constant that holds them. */
export const TIMER_MODULES: Record<string, Declared> = {
  sweepTimer: 'core', purgeTimer: 'core', mailTimer: 'core', trialTimer: 'core', costTimer: 'core', auditTimer: 'core',
  transshipTimer: 'ops_docs', aisTimer: 'ops_docs',
  salesTimer: 'core', // the pass above, each of whose jobs is listed in JOB_MODULES
};

/**
 * Every tick (a unit of scheduled work a pass runs for one job or company) and the module it belongs to. apps/worker/test/job-modules.unit.test.ts fails if a `*Tick` is exported
 * and not listed here, and checks that each tick is called only inside the pass of its own module (or a Core pass for a Core tick).
 */
export const TICK_MODULES: Record<string, Declared> = {
  chaseTick: 'sales', rateExpiryTick: 'sales',
  operationsTick: 'ops_docs', followupTick: 'ops_docs', docDeadlinesTick: 'ops_docs',
  customsTick: 'customs', bondedTick: 'customs',
  freeTimeTick: 'core',      // free-time alerts (B5): Core, in jobClocksEverywhere
  statusAgeTick: 'customs',  // status held too long: the country profile's escalation rules
  reExportTick: 'customs',   // the re-export deadline of temporarily admitted goods (B5 follow-up)
  manifestTick: 'customs',   // the daily manifest task and its escalation (B7)
  transportTick: 'transport', accountsTick: 'accounts',
  alertRulesTick: 'core', reportsTick: 'core',
};

/**
 * Work that is not a pass or a tick but still happens without a person asking: queue jobs, and what runs inside a pass or an inbound message. Each names the module whose licence
 * it needs and how it is held to it.
 */
export const QUEUE_JOB_MODULES: Record<string, Declared> = { extract: 'core', reconcile: 'ops_docs' };
export const TRIGGERED_WORK: Record<string, { module: Declared; where: string }> = {
  'customs deadline tasks and pre-filing deadline': { module: 'customs', where: 'customsTick (customsEverywhere)' },
  're-export deadline alerts': { module: 'customs', where: 'reExportTick (customsClearanceEverywhere)' },
  'status-age escalation (inspection slot, fees, port charges, gate-out)': { module: 'customs', where: 'statusAgeTick (customsClearanceEverywhere)' },
  'free-time alerts': { module: 'customs', where: 'freeTimeTick (customsEverywhere)' },
  'manifest daily task and escalation': { module: 'customs', where: 'manifestTick (customsEverywhere)' },
  'post-filing audit sampling': { module: 'customs', where: 'auditDeclaration in customsEverywhere' },
  'customs request intake from an email': { module: 'customs', where: 'openCustomsRequest in processInbound, behind dbEntitlements(tx).has(customs)' },
  'document follow-up brought forward to the arrival': { module: 'ops_docs', where: 'followupTick (followupsEverywhere)' },
  'module trial warnings': { module: 'core', where: 'trialLifecycle (trialTimer)' },
};
