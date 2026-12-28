/**
 * Real use of `/manage` for the idle clock. Moving between pages inside the app sends
 * only data requests, and the proxy ignores those: a page that refreshes itself sends
 * the same ones. So the page reports a click or a key press itself, now and then.
 */

/** Answers nothing; the proxy sees the report and renews the idle clock. */
export const ACTIVITY_PATH = "/manage/actief";
/**
 * Only a page of our own can send this: from another site the browser first asks for
 * permission (CORS), which nobody gives. The same holds for `next-action`.
 */
export const ACTIVITY_HEADER = "x-cloxa-activity";

/** Far below the 30 minutes, and few enough to cost nothing. */
export const REPORT_EVERY_MS = 3 * 60_000;

/**
 * Called for every click and key press; reports at most once per `REPORT_EVERY_MS`.
 * A report that did not get through counts as none: the next press tries again.
 */
export function createActivityReporter(
  send: () => Promise<boolean>,
  now: () => number = Date.now,
): (event: Pick<Event, "isTrusted">) => void {
  let reportedAt = Number.NEGATIVE_INFINITY;
  return (event) => {
    // A click made by a script is not somebody at the screen.
    if (!event.isTrusted) return;
    const at = now();
    if (at - reportedAt < REPORT_EVERY_MS) return;
    const before = reportedAt;
    reportedAt = at;
    void send().then(
      (arrived) => {
        if (!arrived) reportedAt = before;
      },
      () => {
        reportedAt = before;
      },
    );
  };
}
