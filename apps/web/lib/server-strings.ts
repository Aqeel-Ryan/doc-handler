import { uiText } from './tr';

/** English messages the API (and this app's proxy) send in `error.message`, listed so each has an Arabic entry; errorText() in lib/client.ts translates them. */
export const SERVER_LABELS: string[] = [
  uiText("Email or password is incorrect."),
  uiText("Please sign in."),
  uiText("Cross-site request refused."),
  uiText("The service is not answering. Try again in a moment."),
  uiText("Something went wrong on our side. Try again."),
  uiText("That could not be found."),
  uiText("You cannot do that."),
  uiText("This RFQ is not yours to change."),
  uiText("You cannot change freight partners."),
  uiText("Every partner needs at least one valid email address."),
  uiText("A route needs an origin and a destination country."),
  uiText("Check the quote: currency, price and unit are needed."),
  uiText("That edit is not valid."),
  uiText("That correction is not valid."),
  uiText("That draft could not be found."),
  uiText("This message is no longer a draft: it cannot be edited."),
  uiText("Give at least one valid email address."),
  uiText("The subject cannot be empty."),
  uiText("This RFQ is closed, so partners are not asked."),
  uiText("Sourcing is already closed."),
  uiText("This RFQ is not asking partners."),
];
