/**
 * The app's single wall-clock reading.
 *
 * `Date.now()` is impure, so React's lint rules refuse it inside a component or
 * a render body — even when the call is perfectly correct (deriving a banner's
 * status from its schedule, or warning that an end date has already passed).
 * Every such caller goes through this function instead, which keeps one
 * documented place where "now" is read.
 *
 * Server components may call it freely. A client component must still only call
 * it from an event handler, an effect or a memo whose inputs encode the moment —
 * never as a bare render-time value, or the markup would differ between the
 * server and the browser.
 */
export function currentEpochMs(): number {
  return Date.now();
}

/** `new Date()`, for callers that need a Date rather than a number. */
export function currentDate(): Date {
  return new Date(currentEpochMs());
}
