import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ZodTypeAny } from 'zod';
import * as S from './schemas.ts';

const body = (schema: ZodTypeAny, mime = 'application/json') => ({
  requestBody: { required: true, content: { [mime]: { schema: zodToJsonSchema(schema, { target: 'openApi3' }) } } },
});
const ok = { responses: { 200: { description: 'OK' } } };

export function openApiDocument() {
  return {
    openapi: '3.0.3',
    info: { title: 'MARSA Module 3 — Document Consistency', version: '0.1.0' },
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
    security: [{ bearer: [] }],
    paths: {
      '/today': { get: { summary: 'Findings due in the next 72 hours, ranked', ...ok } },
      '/tenant': { get: { summary: 'Current tenant (name for the app shell)', ...ok } },
      '/shipments': {
        get: { summary: 'List shipments', ...ok },
        post: { summary: 'Create a shipment', ...body(S.CreateShipment), ...ok },
      },
      '/shipments/{id}': {
        get: { summary: 'Shipment file: deadlines, documents, reference summary, findings, timeline', ...ok },
        patch: { summary: 'Edit shipment details (re-checks it when the lane changes)', ...body(S.UpdateShipment), ...ok },
        delete: { summary: 'Delete a shipment with no documents or findings (otherwise archive it)', ...ok },
      },
      '/shipments/{id}/documents': {
        post: {
          summary: 'Upload a document (multipart: file + optional doc_type)',
          requestBody: {
            required: true,
            content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, ...(zodToJsonSchema(S.UploadFields, { target: 'openApi3' }) as { properties: object }).properties } } } },
          },
          ...ok,
        },
      },
      '/shipments/{id}/reconcile': { post: { summary: 'Re-run reconciliation (idempotent: produces a delta)', ...ok } },
      '/documents/{id}/file': { get: { summary: 'Original document bytes', ...ok } },
      '/documents/{id}/review': {
        get: { summary: 'Fields for review with confidence, provenance and verifier results', ...ok },
        post: { summary: 'Confirm or correct fields', ...body(S.ReviewSubmission), ...ok },
      },
      '/documents/{id}/type': { post: { summary: 'Set document type (triage)', ...body(S.SetType), ...ok } },
      '/documents/{id}/subtype': { post: { summary: 'Choose draft or final for a document extracted under its family', ...body(S.SetType), ...ok } },
      '/review-tasks': { get: { summary: 'Open review tasks', ...ok } },
      '/review-tasks/{id}/complete': { post: { summary: 'Complete a review task', ...body(S.TaskComplete), ...ok } },
      '/findings/{id}/state': { post: { summary: 'Record a human verdict on a finding', ...body(S.FindingStateChange), ...ok } },
      '/settings/tolerances': { get: { summary: 'Rules with a tolerance: YAML default and this tenant\'s override', ...ok } },
      '/settings/tolerances/{ruleId}': {
        post: { summary: 'Override a rule tolerance for this tenant', ...body(S.ToleranceOverride), ...ok },
        delete: { summary: 'Back to the YAML tolerance', ...ok },
      },
      '/purge': { get: { summary: 'Dry run: archived shipments past retention that a purge would delete, and purge history', ...ok } },
      '/purge/shipments/{id}': { post: { summary: 'Purge one archived shipment past retention', ...ok } },
      '/purge/all': { post: { summary: 'Purge every shipment in the preview (expected_count must match)', ...body(S.PurgeAll), ...ok } },
      '/findings/{id}/comments': { post: { summary: 'Comment on a finding (does not change its state)', ...body(S.FindingComment), ...ok } },
      '/shipments/{id}/archive': { post: { summary: 'Archive or restore a shipment', ...body(S.ArchiveShipment), ...ok } },
      '/findings/{id}/draft/approve': { post: { summary: 'Approve the draft chase message (recorded only; Phase 1 sends nothing)', ...body(S.DraftApprove), ...ok } },
      '/fields/{id}/provenance': { get: { summary: 'Where a value came from and why it is believed', ...ok } },
      '/documents/{id}/retry-extraction': { post: { summary: 'Re-run extraction on a document whose extraction could not run or failed', ...ok } },
      '/documents/{id}/read-again': { post: { summary: 'Queue a document stuck being read (its reading job was lost) again', ...ok } },
      '/shipments/{id}/retry-extraction': { post: { summary: 'Re-run extraction on every such document in the shipment; returns the number queued', ...ok } },
      '/customs-lookup/{code}': { get: { summary: 'GCC tariff line for a 12-digit code as printed (spaces and dots ignored); not_found reads "not found in this edition, check"', ...ok } },
    },
  };
}
