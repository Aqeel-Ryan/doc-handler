// Agent prototype (docs/plans/AGENT-PROTOTYPE.md). Behind the company setting agent_prototype, OFF by default.
export { OPTION_LABEL_MAX, QUESTION_MAX_LINES, validateCard, wordingProblems, optionForKey, type CardOption, type CardEvidence, type NewCard, type OptionKind } from './cards.ts';
export { cardsForShipment, factLine, contentHash, roleLabel, docLabel, CARD_TTL_HOURS, CALL_BACK_HOURS, type FindingRow, type ContactRow, type Draft } from './build.ts';
export {
  AgentError, agentPrototypeOn, agentPrototypeEnabled, setAgentPrototype, ensureCase, raiseCards, waitingCards, decisionCounts, getCard,
  caseTimeline, chooseOption, type Card, type Channel, type Next,
} from './cockpit.ts';
export { applyChoice, buttonId, cardMessage, deliverWaiting, handleInbound, replyFor, type ChatOptions } from './chat.ts';
