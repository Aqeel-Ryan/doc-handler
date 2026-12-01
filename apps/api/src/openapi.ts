import { z } from 'zod';
import { ERROR_CODES, MODULES, MODULE_LABEL } from '@marsa/kernel';
import * as S from './schemas.ts';
import { routeCatalogue } from './route-catalogue.ts';

const body = (schema: z.ZodType, mime = 'application/json') => ({
  requestBody: { required: true, content: { [mime]: { schema: z.toJSONSchema(schema, { target: "openapi-3.0", unrepresentable: "any" }) } } },
});
const ok = { responses: { 200: { description: 'OK' } } };

function detailedPaths(): Record<string, Record<string, Record<string, unknown>>> {
  return {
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
            content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, ...(z.toJSONSchema(S.UploadFields, { target: "openapi-3.0", unrepresentable: "any" }) as { properties: object }).properties } } } },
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
  };
}

const humanise = (handler: string) => handler.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
const ERROR_STATUSES: Record<string, string> = { 400: 'The request was refused as written.', 401: 'Not signed in.', 402: 'The plan does not allow changes.', 403: 'Not allowed.', 404: 'Not found.', 409: 'Conflicts with the current state.', 429: 'Too many attempts.' };

/**
 * The API description, built from the routes themselves (route-catalogue.ts), so it covers every route and cannot go stale. Each operation names its module (tag), what it needs (`x-need`: `public`, `any`,
 * or the permissions), and the one error shape every failure has. Request bodies and summaries are written out for the routes in `detailedPaths`; the other routes are listed with their parameters only
 * (their bodies are checked inside the handlers, not declared). Served at GET /openapi.json.
 */
export function openApiDocument(controllers: readonly object[]) {
  const detail = detailedPaths();
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routeCatalogue(controllers)) {
    const params = [...r.path.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => ({ name: m[1]!, in: 'path', required: true, schema: { type: 'string' } }));
    const extra = detail[r.path]?.[r.method] ?? {};
    const responses = { 200: { description: 'OK' }, ...Object.fromEntries(Object.entries(ERROR_STATUSES).map(([c]) => [c, { $ref: `#/components/responses/E${c}` }])) };
    (paths[r.path] ??= {})[r.method] = {
      operationId: `${r.controller}.${r.handler}`, summary: humanise(r.handler), tags: [r.module], 'x-need': r.need,
      ...(r.need === 'public' ? { security: [] } : {}),
      ...(params.length ? { parameters: params } : {}),
      ...extra,
      responses: { ...responses, ...((extra as { responses?: object }).responses ?? {}) },
    };
  }
  const errorResponses = Object.fromEntries(Object.entries(ERROR_STATUSES).map(([c, d]) => [`E${c}`, { description: d, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }]));
  return {
    openapi: '3.0.3',
    info: { title: 'MARSA API', version: '0.1.0', description: 'Every route of the MARSA API. Errors all have the shape in components.schemas.Error; branch on `error_code`, never on `message`. See docs/reference/API-ERRORS.md.' },
    tags: ['core', ...MODULES].map((name) => ({ name, description: name === 'core' ? 'Always on for every company.' : `Needs the ${MODULE_LABEL[name as keyof typeof MODULE_LABEL]} module.` })),
    components: {
      securitySchemes: {
        cookieSession: { type: 'apiKey', in: 'cookie', name: '__Host-marsa_session', description: 'A signed-in person. A change also needs the X-CSRF-Token header (the value of the __Host-marsa_csrf cookie).' },
        csrf: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' },
        bearer: { type: 'http', scheme: 'bearer', description: 'A service login (API token).' },
      },
      schemas: {
        Error: {
          type: 'object', required: ['statusCode', 'message', 'error_code'],
          properties: {
            statusCode: { type: 'integer' }, error: { type: 'string', description: 'The HTTP status name.' }, message: { type: 'string', description: 'English, for a person. May be reworded: do not branch on it.' },
            error_code: { type: 'string', description: 'A stable identifier. Either one of the documented codes or one the status implies (bad_request, unauthenticated, forbidden, not_found, conflict, rate_limited, server_error, ...).', examples: Object.keys(ERROR_CODES) },
            reason: { type: 'string', description: 'Set by some routes; when it is a plain identifier it is also the error_code.' },
            code: { type: 'string', description: 'The message template the web translates from. A sentence; not an identifier.' }, params: { type: 'object', additionalProperties: { type: 'string' } },
            module: { type: 'string', description: 'With module_not_licensed and module_read_only: which module.' },
          },
        },
      },
      responses: errorResponses,
    },
    security: [{ cookieSession: [], csrf: [] }, { bearer: [] }],
    paths,
  };
}
