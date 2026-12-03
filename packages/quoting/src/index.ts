// The pure parts: no database. The services that read and write are in './service'.
export { QuotingError, type QuotingErrorCode } from './errors.ts';
export { neededComponents, comparedPrice, INCOTERMS, type Needed, type Component, type Part, type CustomerRole, type Compared, type ComparedReason, type PartResult, type PartState, type PricedInput } from './compare/components.ts';
export { convert, type FxRates } from './compare/fx.ts';
export { convertWithSources, ageDays, isStale, anyStale, oldestAsOf, staleWarning, distinctRates, usedRate, type RateBook, type RateRow, type UsedRate, type Converted } from './fx/convert.ts';
export { priceFor, round2, markupResult, markupForMargin, type MarkupResult } from './margin/price.ts';
export { unpricedItems, ackSatisfied, exclusionLines, exclusionText, EXCLUSION_WORDS, type UnpricedItem, type Exclusion } from './compare/ack.ts';
export { priceTariffLines, quantityFor, equipmentKeyOf, TARIFF_BASES, TARIFF_MODES, TARIFF_EQUIPMENT, type TariffBasis, type TariffLine, type TariffCargo, type PricedTariffLine, type UnpricedTariffLine, type TariffPricing } from './tariff/price.ts';
export { NO_TARIFF_LINE, type TariffOffer } from './compare/components.ts';
export { reasonText, reasonLink, localizeReason, REASON_CODES, WORDS_AS_STORED_CODES, EXCHANGE_RATES_PATH, type ReasonLang } from './reasons.ts';
