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
];
