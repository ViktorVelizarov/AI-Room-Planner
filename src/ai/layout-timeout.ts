// How long one layout call may take, for Claude and for Gemini alike. A layout is a longer piece of thinking than a
// list of what is in a photo: on the first real runs (US-21) two of three layout calls to Gemini did not finish in
// 60 s, and Gemini answered 504 DEADLINE_EXCEEDED, since its SDK sends the timeout to the server as its deadline.
// So layouts have their own, longer, deadline.

export const DEFAULT_LAYOUT_TIMEOUT_S = 120;
/** The shortest and the longest deadline that can be asked for. The longest makes four calls one after the other, which is what a request may need, fit in 10 minutes. */
export const MIN_LAYOUT_TIMEOUT_S = 10;
export const MAX_LAYOUT_TIMEOUT_S = 150;

/**
 * The deadline of one layout call, in milliseconds: LAYOUT_TIMEOUT_S (or GEMINI_LAYOUT_TIMEOUT_S, its name from
 * when only Gemini made layouts) if it is a whole number of seconds from 10 to 150, else 120 s. Nothing, or white
 * space, is no number in that range (0 and NaN).
 */
export function getLayoutTimeoutMs(value = process.env.LAYOUT_TIMEOUT_S || process.env.GEMINI_LAYOUT_TIMEOUT_S): number {
  const seconds = Number(value);
  const valid = Number.isInteger(seconds) && seconds >= MIN_LAYOUT_TIMEOUT_S && seconds <= MAX_LAYOUT_TIMEOUT_S;
  return (valid ? seconds : DEFAULT_LAYOUT_TIMEOUT_S) * 1000;
}
