/** Role names as people see them. (Shared by server and client components.) */
export const ROLE_NAME: Record<string, string> = {
  owner: 'Owner', manager: 'Manager', operations: 'Operations', sales_manager: 'Sales manager', sales_coordinator: 'Sales coordinator', customs_declarant: 'Customs declarant', finance: 'Finance', viewer: 'Viewer', staff: 'Team member',
};

/** Names of the functions a job passes through (a company groups these into its own departments). */
export const DEPARTMENT_NAME: Record<string, string> = {
  sales: 'Sales and customer service', documentation: 'Documentation', operations: 'Operations', customs: 'Customs clearance', transport: 'Transport', accounts: 'Accounts',
};

interface MeLike { user: { role: string } | null; departments?: string[] }
/** Whether this person works the shipment files (documents, review, alerts). A team member does only in Documentation, Operations or Customs; every older role keeps its access. */
export const worksShipmentFiles = (me: MeLike | null): boolean =>
  !me?.user || me.user.role !== 'staff' || (me.departments ?? []).some((d) => d === 'documentation' || d === 'operations' || d === 'customs');
/** Tracking is for Operations and Transport as well. */
export const worksTracking = (me: MeLike | null): boolean =>
  !me?.user || me.user.role !== 'staff' || (me.departments ?? []).some((d) => d === 'operations' || d === 'customs' || d === 'transport');
