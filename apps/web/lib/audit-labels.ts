/** Plain labels for audit actions in the shipment timeline and the audit log. Unknown actions are shown as recorded. */
const ACTIONS: Record<string, string> = {
  'shipment.created': 'Shipment added',
  'shipment.updated': 'Shipment details changed',
  'shipment.archived': 'Shipment archived',
  'shipment.unarchived': 'Shipment restored',
  'shipment.reconciled': 'Documents compared',
  'shipment.participant_added': 'Person added to the shipment',
  'shipment.participant_removed': 'Person removed from the shipment',
  'document.received': 'Document received',
  'document.duplicate_upload': 'File uploaded again',
  'document.type_set': 'Document type chosen',
  'document.subtype_chosen': 'Draft or final chosen',
  'document.extraction_retried': 'Read again',
  'document_version.file_restored': 'Stored file restored',
  'finding.commented': 'Comment',
  'finding.accepted': 'Problem closed: proceed anyway',
  'finding.waived': 'Problem closed: waived',
  'finding.false_positive': 'Problem closed: not a real problem',
  'finding.open': 'Problem reopened',
  'draft.approved': 'Message copied',
  'draft.copied': 'Message copied',
  'message.sent': 'Message sent',
  'message.reply_received': 'Reply received',
  'mail.linked': 'Email linked',
  'field.confirmed': 'Value confirmed',
  'field.corrected': 'Value corrected',
  'field.removed': 'Value removed',
  'review_task.completed': 'Review item closed',
  'shipment.purged': 'Shipment removed for good',
  'shipment.deleted': 'Shipment deleted',
  'shipment.deletion_alerted': 'Seniors alerted of the deletion',
  'shipment.restored_after_delete': 'Shipment restored after deletion',
  'shipment.context_applied': 'Shipment details read from documents',
  'document.classified': 'Document type recognised',
  'document.extracted': 'Document read',
  'document.review': 'Values to confirm',
  'document.triage': 'Document type not identified',
  'document.match_conflict': 'Might belong to another shipment',
  'document.rejected_malware': 'File refused: failed the safety scan',
  'document.read_again': 'Queued to be read again',
  'document.read_gave_up': 'No values recorded after several tries',
  'finding.opened': 'Problem found',
  'finding.reopened': 'Problem reopened',
  'finding.resolved': 'Problem resolved: documents now agree',
  'deadline.set': 'Cut-off read from documents',
  'rule.auto_disabled': 'Check paused: too many false alarms',
  'rule.tolerance_set': 'Tolerance changed',
  'rule.tolerance_reset': 'Tolerance reset to default',
  'auth.signed_in': 'Signed in',
  'auth.sign_in_locked': 'Sign-in locked after failed attempts',
  'auth.password_changed': 'Password changed',
  'auth.dev_password_reset': 'Password reset (development only)',
  'user.invited': 'Invite link made',
  'user.invite_revoked': 'Invite cancelled',
  'user.invite_accepted': 'Invite accepted',
  'user.created': 'Account created',
  'user.role_changed': 'Role changed',
  'user.scope_changed': 'Shipments they see changed',
  'user.deactivated': 'Account deactivated',
  'user.reactivated': 'Account reactivated',
  'service.created': 'Service login added',
  'service.revoked': 'Service login removed',
  'service.rotated': 'Service login key replaced',
  'permission.denied': 'Refused: not allowed for this role',
  'data.exported': 'Data exported',
  'settings.purge_retention_changed': 'Retention period changed',
  'mailbox.started': 'Mailbox reading started',
  'mailbox.disconnected': 'Mailbox disconnected',
  'mailbox.limits_changed': 'Mailbox limits changed',
  'mailbox.reconnect_needed': 'Mailbox needs reconnecting',
};

export function actionLabel(action: string, data?: Record<string, unknown>): string {
  if (action === 'message.sent') return `Message sent${data?.sandbox ? ' (Sandbox)' : ''}: ${typeof data?.subject === 'string' ? data.subject : ''}`;
  if (action === 'mail.linked') return `Email${typeof data?.from === 'string' ? ` from ${data.from}` : ''}: ${typeof data?.subject === 'string' && data.subject ? data.subject : '(no subject)'}`;
  const base = ACTIONS[action] ?? action;
  const subject = typeof data?.subject === 'string' ? data.subject : typeof data?.filename === 'string' ? data.filename : null;
  return subject && (action.startsWith('mail.') || action.startsWith('message.') || action === 'document.received') ? `${base}: ${subject}` : base;
}

/** "Sara" for a signed-in user, "service: mail-worker" for a service login, "MARSA" for the system. */
export function actorLabel(actor: string, name?: string | null, unverified?: boolean): { name: string; unverified: boolean } {
  if (name) return { name, unverified: false };
  if (actor.startsWith('service:')) return { name: `service: ${actor.slice(8)}`, unverified: false };
  if (actor.startsWith('system:')) return { name: actor === 'system:restore' ? 'restore' : 'MARSA', unverified: actor === 'system:restore' || !!unverified };
  return { name: actor.replace(/^user:/, ''), unverified: unverified ?? actor.startsWith('user:') };
}
