import { uiText } from './tr';
/** Role names as people see them. (Shared by server and client components.) */
export const ROLE_NAME: Record<string, string> = {
  owner: uiText('Owner'), manager: uiText('Manager'), operations: uiText('Operations'), sales_manager: uiText('Sales manager'), sales_coordinator: uiText('Sales coordinator'), customs_declarant: uiText('Customs declarant'), finance: uiText('Finance'), viewer: uiText('Viewer'), staff: uiText('Team member'),
};

/** Names of the functions a job passes through (a company groups these into its own departments). */
export const DEPARTMENT_NAME: Record<string, string> = {
  sales: uiText('Sales and customer service'), documentation: uiText('Documentation'), operations: uiText('Operations'), customs: uiText('Customs clearance'), transport: uiText('Transport'), accounts: uiText('Accounts'),
};

interface MeLike { user: { role: string } | null; departments?: string[] }
/** Whether this person works the shipment files (documents, review, alerts). A team member does only in Documentation, Operations or Customs; every older role keeps its access. */
export const worksShipmentFiles = (me: MeLike | null): boolean =>
  !me?.user || me.user.role !== 'staff' || (me.departments ?? []).some((d) => d === 'documentation' || d === 'operations' || d === 'customs');
/** Tracking is for Operations and Transport as well. */
export const worksTracking = (me: MeLike | null): boolean =>
  !me?.user || me.user.role !== 'staff' || (me.departments ?? []).some((d) => d === 'operations' || d === 'customs' || d === 'transport');
