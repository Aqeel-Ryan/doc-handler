// Agent prototype (docs/plans/AGENT-PROTOTYPE.md). Behind the company setting agent_prototype, OFF by default.
export { OPTION_LABEL_MAX, QUESTION_MAX_LINES, validateCard, wordingProblems, optionForKey, type CardOption, type CardEvidence, type NewCard, type OptionKind } from './cards.ts';
export { cardsForShipment, factLine, contentHash, roleLabel, docLabel, CARD_TTL_HOURS, CALL_BACK_HOURS, type FindingRow, type ContactRow, type Draft } from './build.ts';
export {
  AgentError, agentPrototypeOn, agentPrototypeEnabled, setAgentPrototype, ensureCase, raiseCards, waitingCards, decisionCounts, getCard,
  caseTimeline, chooseOption, type Card, type Channel, type Next,
} from './cockpit.ts';
export {
  applyChoice, dbChoicePorts, type ChoicePorts, buttonId, cardMessage, deliverWaiting, clearChat, handleInbound, settleChatBatch, replyFor, resolveReply, nextCard, handledText,
  awaitingIds, movedText, HELP, VOICE, AMBIGUOUS, NONE_WAITING, NOT_ON_CARD, type ChatOptions, type SentCard, type ReplyTarget,
} from './chat.ts';
export {
  snapshotData, snapshotText, snapshotMessage, numberProblems, problemLine, sensitiveField, statusRequest, noShipment, snapLink, snapButtonId, snapPath,
  SNAP_ID, type SnapshotData,
} from './snapshot.ts';
export {
  BATCH_QUIET_MS, RECENT_SHIPMENTS, INTAKE_ID, LATER_TITLE, NOT_A_FILE, NO_MEDIA, fileKind, storedName, referencesIn, intakeRowId, settleStep, shipmentList,
  filedAck, moreAck, moreLaterAck, pickedAck, laterAck, spreadsheetLine, refusedSentence, receiveFile, settleBatch, decideBatch, openBatch,
  fileUnfiled, fileUnfiledRefusal, fileRefusal, dbFileRunner, NO_FILE, NO_SHIPMENT_HERE, type FileRefusal, type FileRefusalCode, type FileOps, type FileRunner,
  type FileKind, type BatchView, type SettleStep, type AckCounts, type IntakeWho,
} from './intake.ts';
export * from './effects.ts';
export {
  pushEverywhere, pushChat, pushDecision, allRead, windowOpen, darkPhotoLines, PUSH_EXPIRY_MS,
  type PushAdapters, type PushOptions, type ReplyNoticeFn, type ReadDoc,
} from './push.ts';
// Reply notices (CORR4): the one-line notice for a labelled reply, and the notice with its case owner.
export { replyNotice } from './build.ts';
export { replyNoticeFor } from './cockpit.ts';
// The document-type question (CHAT4).
export { typeCards, likelyTypes, typeLabel, typeSetReply, typeOtherLink, typeCardFilename, TYPE_SUBJECT, type UntypedDocument } from './snapshot.ts';
export { type TypeOutcome } from './chat.ts';
export { unfiledLink, UNFILED_PATH } from './intake.ts';
