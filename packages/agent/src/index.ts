// Agent prototype (docs/AGENT-PROTOTYPE.md). Behind the company setting agent_prototype, OFF by default.
export { OPTION_LABEL_MAX, QUESTION_MAX_LINES, validateCard, wordingProblems, optionForKey, type CardOption, type CardEvidence, type NewCard, type OptionKind } from './cards.ts';
export { cardsForShipment, factLine, docList, contentHash, roleLabel, docLabel, CARD_TTL_HOURS, type FindingRow, type ContactRow, type EvidenceItem } from './build.ts';
export {
  AgentError, agentPrototypeOn, agentPrototypeEnabled, setAgentPrototype, ensureCase, raiseCards, waitingCards, cockpitCounts, getCard,
  caseTimeline, chooseOption, type Card, type Channel,
} from './cockpit.ts';
