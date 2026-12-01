import { redirect } from 'next/navigation';

/** Alerts are in Tasks now (Everything else). The old address keeps working; no alert was deleted. */
export default function AlertsPage() { redirect('/tasks?segment=other'); }
