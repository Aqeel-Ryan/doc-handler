/**
 * MODULE 3 public API. Apps import only from here.
 */
export * from './deps.ts';
export * from './factory.ts';
export { ingestUpload, UploadRejected, type UploadInput, type UploadResult } from './ingest/upload.ts';
export { examplesFor, recordExample, snippetFor, SNIPPET_MAX, type Example } from './extract/evidence.ts';
export { markExtractionFailed, processDocumentVersion } from './extract/run.ts';
export { DEFAULT_MAX_READ_ATTEMPTS, readAgain, requeueWaitingDocuments } from './extract/requeue.ts';
export { submitFieldReview, setDocumentType, chooseDocumentSubtype, completeTask, retryExtraction, ReviewError, type FieldDecision } from './extract/review.ts';
export { reconcileShipment, requirementsFor, type ReconcileSummary } from './reconcile/run.ts';
export { evaluate, type Snapshot, type Outcome, type Candidate } from './reconcile/engine.ts';
export { loadRules } from './reconcile/rules-loader.ts';
export { setFindingState, recalibrate, addFindingComment, approveDraft, type HumanState } from './findings/state.ts';
export { createShipment, updateShipment, setShipmentArchived, deleteShipment, addExpectedDocument, removeExpectedDocument, ShipmentError, type ShipmentPatch } from './shipments/manage.ts';
export { PURGED_CHAT_TEXT, purgeCandidates, purgeShipment, purgeAllDue, retentionDays, purgeDeletedDue, purgeDeletedDueEverywhere, deletedDue, DELETED_RETENTION_DAYS } from './shipments/purge.ts';
export { toleranceView, setTolerance, SettingsError } from './settings/settings.ts';
export { tenantInfo, setRetention } from './settings/company.ts';
export * as queries from './queries/index.ts';
export { fieldVerifiers, documentVerifiers, iso6346CheckDigit, ibanMod97 } from './verify/tier-a.ts';
export { classifyHeuristic } from './extract/classify.ts';
export { postprocess, gate } from './extract/postprocess.ts';
export { extractionV2Enabled, setExtractionV2, reextractShipment, reextractPreview, reextractNote } from './extract-v2/admin.ts';
export { answerPairing, PairingError } from './extract-v2/pairing.ts';
export { evaluateV2, DEFAULT_WEIGHT_TOLERANCE } from './extract-v2/checks.ts';
export { EXTRACTION_SCHEMA_VERSION_V2, v2Spec, extractionJsonSchemaV2, extractionValidatorV2 } from './extract-v2/spec.ts';
export { decideReplacement, replacementIncomingDocument, refreshReplacementProposal, documentNumberOf, ReplacementError, type ReplacementDecision } from './versions/replace.ts';
export { previewReplacement, previewReplacementTx, resolvePartyName, shipmentPartyName, afterReplacement, agreementCount, diffVersions, dryRunReplacement, isSensitivePath, isSensitiveChange, type ReplacementPreview, type ReplacementChange, type StillOpen, type PreviewContext } from './versions/preview.ts';
export { markWrongOnDocument, documentProblems, setHandling, requestDrafts, correctionFor, shipmentContacts, saveShipmentContact, JobError, WRONG_RULE, type RequestDraft, type DocumentProblem } from './review/job.ts';
export { buildChecklist, documentState, type Checklist, type ChecklistRow, type ChecklistState } from './checklist.ts';
export { shipmentDocumentLegs } from './extract-v2/doc-legs.ts';
export { correctionMessage, problemSentence, knownTo, fieldNoun, withUnit, agreed, fmtDeadline, deadlineZone, docName, type ProblemFacts, type CorrectionInput } from './findings/correction.ts';
export { findingFacts, shipmentRefs, type FindingFacts } from './findings/correction-data.ts';
export { triageHolds, acceptAgreeingHolds, type HeldTriage, type HeldValue } from './review/holds.ts';
export * as realScans from './eval/real-scans.ts';
export { palletLimits, setPalletLimits, DEFAULT_PALLET_LIMITS } from './reconcile/plausibility.ts';
export { listOwnVats, saveOwnVats, findSellerVat, decideDirection, normaliseVat, type OwnVat } from './extract/direction.ts';
