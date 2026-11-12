import { DEFAULT_SCOPE, type Role } from './permissions.ts';

/**
 * Departments of a freight forwarder (the reference table: five teams; in a 10-30 person firm one person often
 * covers two, so a person has one department but an Owner/Manager can move or work across them).
 *
 * This file is the catalogue: what each department owns, the documents it handles, what it hands on. The
 * stages each department's jobs move through live in @marsa/module-workflow (stages.ts).
 */

export const DEPARTMENTS = ['sales', 'operations', 'customs', 'transport', 'accounts'] as const;
export type Department = (typeof DEPARTMENTS)[number];

export interface DepartmentInfo {
  label: string;
  short: string;
  owns: string;
  documents: string[];
  /** The departments a job normally moves to from here (a job can also be returned to the one before). */
  next: Department[];
  /** What the person in this department sees first. */
  workspace: string;
}

export const DEPARTMENT_INFO: Record<Department, DepartmentInfo> = {
  sales: {
    label: 'Sales and customer service', short: 'Sales',
    owns: 'Enquiries, quotes, winning the job, client updates',
    documents: ['Quotation', 'Booking confirmation'],
    next: ['operations'],
    workspace: 'Enquiries and quotes',
  },
  operations: {
    label: 'Operations and documentation', short: 'Operations',
    owns: 'The shipment file: bookings, documents, arrival notices, delivery orders, tracking',
    documents: ['House and master bill of lading', 'Commercial invoice', 'Packing list', 'Certificate of origin', 'Arrival notice', 'Delivery order'],
    next: ['customs', 'transport'],
    workspace: 'Shipment files',
  },
  customs: {
    label: 'Customs clearance', short: 'Customs',
    owns: 'The declaration, duty, inspections, release',
    documents: ['Import or export declaration', 'Permits', 'Duty receipts'],
    next: ['transport', 'accounts'],
    workspace: 'Declarations and clearance',
  },
  transport: {
    label: 'Transport', short: 'Transport',
    owns: 'Trucks, port appointments, delivery, empty container return',
    documents: ['Delivery note', 'Proof of delivery', 'Gate pass'],
    next: ['accounts'],
    workspace: 'Deliveries',
  },
  accounts: {
    label: 'Accounts', short: 'Accounts',
    owns: 'Charges, invoices, supplier payments, credit control, job profit',
    documents: ['Customer invoice', 'Carrier and supplier invoices', 'Receipts'],
    next: [],
    workspace: 'Invoicing and payments',
  },
};

export const isDepartment = (x: unknown): x is Department => typeof x === 'string' && (DEPARTMENTS as readonly string[]).includes(x);

/** Roles that see every department's work (Owner, Manager, and the read-only Viewer). Everyone else sees only their own. */
const ALL_DEPARTMENTS_ROLES: readonly Role[] = ['owner', 'manager', 'viewer'];

export interface DepartmentActor { role: Role; department: Department | null }

/**
 * The departments whose jobs this person may see. A person with a department sees only that one. A person
 * with no department sees all if Owner, Manager or Viewer (and a department-less Finance reads all); an
 * ordinary member with no department yet sees nothing until an Owner assigns one.
 */
export function visibleDepartments(a: DepartmentActor): readonly Department[] {
  if (a.department && !ALL_DEPARTMENTS_ROLES.includes(a.role)) return [a.department];
  if (ALL_DEPARTMENTS_ROLES.includes(a.role) || a.role === 'finance') return DEPARTMENTS;
  return a.department ? [a.department] : [];
}

/** May this person do work on (not just read) a job that is currently in `dept`? */
export function mayWorkIn(a: DepartmentActor, dept: Department): boolean {
  if (a.role === 'viewer' || a.role === 'finance') return false;
  if (a.role === 'owner' || a.role === 'manager') return true;
  return a.department === dept;
}

/** Roles that need a department before they can do anything. */
export const needsDepartment = (role: Role): boolean => role === 'staff';

/** Departments that work the shipment file (documents, findings, tracking). Other departments work from their jobs. */
export const FILE_DEPARTMENTS: readonly Department[] = ['operations', 'customs'];

/**
 * Which shipments a team member sees by default. Operations and Customs work the shipment files, so they see every
 * one; Sales, Transport and Accounts see only the shipments they are on (enforced by the database, like every
 * shipment scope), so a department's people only ever see their own department's work.
 */
export const defaultScopeFor = (role: Role, department: Department | null): 'all' | 'assigned' =>
  role === 'staff' ? (department && FILE_DEPARTMENTS.includes(department) ? 'all' : 'assigned') : DEFAULT_SCOPE[role];
