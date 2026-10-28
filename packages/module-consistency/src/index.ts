/**
 * MODULE 3 public API. Apps import only from here.
 */
export * from './deps.ts';
export * from './factory.ts';
export { ingestUpload, UploadRejected, type UploadInput, type UploadResult } from './ingest/upload.ts';
export { markExtractionFailed, processDocumentVersion } from './extract/run.ts';
export { DEFAULT_MAX_READ_ATTEMPTS, readAgain, requeueWaitingDocuments } from './extract/requeue.ts';
export { submitFieldReview, setDocumentType, chooseDocumentSubtype, completeTask, retryExtraction, ReviewError, type FieldDecision } from './extract/review.ts';
export { reconcileShipment, requirementsFor, type ReconcileSummary } from './reconcile/run.ts';
export { evaluate, type Snapshot, type Outcome, type Candidate } from './reconcile/engine.ts';
export { loadRules } from './reconcile/rules-loader.ts';
export { setFindingState, recalibrate, addFindingComment, approveDraft, type HumanState } from './findings/state.ts';
export { createShipment, updateShipment, setShipmentArchived, deleteShipment, ShipmentError, type ShipmentPatch } from './shipments/manage.ts';
export { purgeCandidates, purgeShipment, purgeAllDue, retentionDays, purgeDeletedDue, purgeDeletedDueEverywhere, deletedDue, DELETED_RETENTION_DAYS } from './shipments/purge.ts';
export { toleranceView, setTolerance, SettingsError } from './settings/settings.ts';
export { tenantInfo, sandboxOn, setSandbox, setRetention } from './settings/company.ts';
export * as queries from './queries/index.ts';
export { fieldVerifiers, documentVerifiers, iso6346CheckDigit, ibanMod97 } from './verify/tier-a.ts';
export { classifyHeuristic } from './extract/classify.ts';
export { postprocess, gate } from './extract/postprocess.ts';
