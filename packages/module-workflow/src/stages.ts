import type { Department } from '@marsa/access';

/**
 * The stages a job moves through inside each function (company departments group functions; see @marsa/access company-departments). A department's first stage is where a job lands when
 * it arrives; its last stage means "my part is done": the job can be handed on (forward) from there.
 *
 * `auto` marks a stage the system moves the job through by itself (the person only reviews the outcome).
 */
export interface Stage { key: string; label: string; hint: string; auto?: boolean }

export const STAGES: Record<Department, readonly Stage[]> = {
  sales: [
    { key: 'enquiry', label: 'Enquiry received', hint: 'Details read from the customer’s email. Check them and start sourcing.', auto: true },
    { key: 'sourcing', label: 'Getting partner quotes', hint: 'Requests go to every freight partner on this route. Replies are read as they arrive.', auto: true },
    { key: 'compare', label: 'Compare quotes', hint: 'Quotes compared at the deadline. Check the cheapest option that fits the dates.' },
    { key: 'quote', label: 'Customer quote', hint: 'The quotation is drafted. Review it and send it to the customer.' },
    { key: 'awaiting', label: 'Awaiting customer', hint: 'Waiting for the customer to accept.', auto: true },
    { key: 'booked', label: 'Booking confirmed', hint: 'Customer accepted and the booking confirmation is out. Hand the job to Operations.' },
  ],
  documentation: [
    { key: 'file_opened', label: 'Shipment file opened', hint: 'Booking is with the carrier. Collect the shipping documents.' },
    { key: 'documents', label: 'Documents in order', hint: 'Bill of lading, invoice, packing list and certificate of origin collected and checked. The job passes to Operations by itself.', auto: true },
  ],
  operations: [
    { key: 'awaiting_departure', label: 'Awaiting departure', hint: 'Documents are in order. Waiting for the vessel to sail.', auto: true },
    { key: 'in_transit', label: 'In transit', hint: 'Vessel has sailed. Track it and send the pre-alert.' },
    { key: 'arrival_notice', label: 'Arrival notice issued', hint: 'Vessel arriving. Arrival notice sent to the consignee.' },
    { key: 'delivery_order', label: 'Delivery order released', hint: 'Delivery order issued. Hand on to Customs and Transport.' },
  ],
  customs: [
    { key: 'declaration_prep', label: 'Preparing declaration', hint: 'Classify the goods and prepare the customs declaration.' },
    { key: 'submitted', label: 'Declaration submitted', hint: 'Waiting for the customs authority.' },
    { key: 'inspection', label: 'Inspection / queries', hint: 'Answer any customs query or inspection.' },
    { key: 'duty_paid', label: 'Duty paid', hint: 'Duty paid and receipt filed.' },
    { key: 'released', label: 'Cleared and released', hint: 'Cargo released by customs. Hand on to Transport.' },
  ],
  transport: [
    { key: 'planning', label: 'Planning delivery', hint: 'Book the truck and the port appointment.' },
    { key: 'port_appointment', label: 'Port appointment booked', hint: 'Gate pass and slot confirmed.' },
    { key: 'in_delivery', label: 'Out for delivery', hint: 'Truck is on the road.' },
    { key: 'delivered', label: 'Delivered', hint: 'Proof of delivery collected.' },
    { key: 'empty_return', label: 'Empty container returned', hint: 'Container back to the depot. Hand on to Accounts.' },
  ],
  accounts: [
    { key: 'charges', label: 'Charges collected', hint: 'Every charge for this job gathered from the carrier and suppliers.' },
    { key: 'invoiced', label: 'Customer invoiced', hint: 'Invoice issued to the customer.' },
    { key: 'payment_pending', label: 'Awaiting payment', hint: 'Chase the customer and pay suppliers.' },
    { key: 'paid', label: 'Paid and closed', hint: 'Everything settled. The job is complete.' },
  ],
};

export const firstStage = (d: Department): string => STAGES[d][0]!.key;
export const lastStage = (d: Department): string => STAGES[d].at(-1)!.key;
export const stageIndex = (d: Department, key: string): number => STAGES[d].findIndex((s) => s.key === key);
export const stageLabel = (d: Department, key: string): string => STAGES[d].find((s) => s.key === key)?.label ?? key;
export const isStageOf = (d: Department, key: string): boolean => stageIndex(d, key) >= 0;
