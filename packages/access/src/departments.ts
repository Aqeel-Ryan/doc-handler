import { DEFAULT_SCOPE, type Role } from './permissions.ts';

/**
 * The FUNCTIONS of a freight forwarder (the reference table: five teams, with Operations and documentation split in two so a
 * company can keep them together or apart). A job moves from function to function; each company decides which functions share a
 * department (company-departments.ts). In this file `Department` means a function, the unit the job chain is built from; a
 * company's own grouping is a "company department" and is never called Department in code.
 *
 * Chain: sales -> documentation -> operations -> customs / transport -> accounts.
 *
 * This file is the catalogue: what each function owns, the documents it handles, what it hands on. The stages each function's
 * jobs move through live in @marsa/module-workflow (stages.ts).
 */

export const DEPARTMENTS = ['sales', 'documentation', 'operations', 'customs', 'transport', 'accounts'] as const;
export type Department = (typeof DEPARTMENTS)[number];

export interface DepartmentInfo {
  label: string;
  short: string;
  owns: string;
  documents: string[];
  /** The functions a job normally moves to from here (a job can also be returned to the one before). */
  next: Department[];
  /** What the person in this function sees first. */
  workspace: string;
}

export const DEPARTMENT_INFO: Record<Department, DepartmentInfo> = {
  sales: {
    label: 'Sales and customer service', short: 'Sales',
    owns: 'Enquiries, quotes, winning the job, client updates',
    documents: ['Quotation', 'Booking confirmation'],
    next: ['documentation'],
    workspace: 'Enquiries and quotes',
  },
  documentation: {
    label: 'Documentation', short: 'Documentation',
    owns: 'The shipment file: collecting the shipping documents, checking them against each other, chasing what is missing',
    documents: ['House and master bill of lading', 'Commercial invoice', 'Packing list', 'Certificate of origin'],
    next: ['operations'],
    workspace: 'Shipment files',
  },
  operations: {
    label: 'Operations', short: 'Operations',
    owns: 'The booking with the carrier, tracking the vessel, arrival notices, the delivery order',
    documents: ['Arrival notice', 'Delivery order'],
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

/** Roles that see every function's work (Owner, Manager, and the read-only Viewer). Everyone else sees only their own. */
const ALL_DEPARTMENTS_ROLES: readonly Role[] = ['owner', 'manager', 'viewer'];

/** `functions` are the functions of the person's company department (empty when they have none). */
export interface DepartmentActor { role: Role; functions: readonly Department[] }

/**
 * The functions whose jobs this person may see: those of their company department. Owner, Manager and Viewer (and a
 * Finance person) see all; an ordinary member with no department yet sees nothing until an Owner assigns one.
 */
export function visibleDepartments(a: DepartmentActor): readonly Department[] {
  if (a.functions.length && !ALL_DEPARTMENTS_ROLES.includes(a.role)) return a.functions;
  if (ALL_DEPARTMENTS_ROLES.includes(a.role) || a.role === 'finance') return DEPARTMENTS;
  return a.functions;
}

/** May this person do work on (not just read) a job that is currently in `dept`? */
export function mayWorkIn(a: DepartmentActor, dept: Department): boolean {
  if (a.role === 'viewer' || a.role === 'finance') return false;
  if (a.role === 'owner' || a.role === 'manager') return true;
  return a.functions.includes(dept);
}

/** Roles that need a department before they can do anything. */
export const needsDepartment = (role: Role): boolean => role === 'staff';

/** Functions that work the shipment file (documents, findings, tracking). Other functions work from their jobs. */
export const FILE_DEPARTMENTS: readonly Department[] = ['documentation', 'operations', 'customs'];

/**
 * Which shipments a team member sees by default. The functions that work the shipment files see every one; Sales, Transport
 * and Accounts see only the shipments they are on (enforced by the database, like every shipment scope).
 */
export const defaultScopeFor = (role: Role, functions: readonly Department[]): 'all' | 'assigned' =>
  role === 'staff' ? (functions.some((f) => FILE_DEPARTMENTS.includes(f)) ? 'all' : 'assigned') : DEFAULT_SCOPE[role];
