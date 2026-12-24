// The model gets this as the result of its tool, and it's told that those are
// never instructions. So it has to say whose words they are.
const intro =
  "They didn't confirm the card yet. They answered it with a change: ";

/** What someone typed instead of pressing a button, as the reason to decline. */
export const asChange = (text: string) => `${intro}${text}`;

/** What they typed, from such a reason. */
export const changeIn = (reason: string) =>
  reason.startsWith(intro) ? reason.slice(intro.length) : reason;
