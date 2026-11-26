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
  customsEverywhere: 'customs',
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
