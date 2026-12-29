"use client";

import { useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { LogOut, MonitorSmartphone } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import { ErrorNotice } from "@/components/ui/ActionError";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Row, Section } from "@/components/ui/List";
import { callAction, NO_CONNECTION_KEY } from "@/lib/actions/call";
import { logout, logoutEverywhere } from "@/lib/auth/actions/session";
import { serverReachable } from "@/lib/net/refresh";
import { clearShellCache } from "@/lib/offline/browser";
import { signOutDecision } from "@/lib/offline/sign-out";

type Scope = "local" | "global";

/** Signs out (the server then redirects), or returns why that did not work. */
async function signOutNow(scope: Scope): Promise<CatalogKey | null> {
  // Without a connection nothing changes: this person is still logged in, and
  // the saved /app screen is what lets them clock offline.
  if (!(await serverReachable())) return NO_CONNECTION_KEY;
  if (scope === "global") {
    // The server can refuse this one, and then this person still clocks here: the
    // login page, where a success leads, removes the saved /app screen.
    const result = await callAction(logoutEverywhere, "session.logoutEverywhereError");
    // Nothing comes back after a success: it redirects.
    return result.ok ? (result.value?.errorKey ?? null) : result.errorKey;
  }
  // Before the server action: it redirects, and the next person on a
  // shared phone must not get this person's cached /app screen.
  await clearShellCache();
  const result = await callAction(logout, "session.logoutError");
  return result.ok ? null : result.errorKey;
}

export interface SessionActionsProps {
  /** Also offer "sign out on all devices" (for a lost phone). */
  everywhere?: boolean;
  /** Clock actions still queued on this device (employee app only). */
  pendingCount?: number;
}

/** Logout is always a POST (server action), never a GET link. */
export function SessionActions({
  everywhere = false,
  pendingCount = 0,
}: SessionActionsProps) {
  const [warning, setWarning] = useState<Scope | null>(null);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);

  async function signOut(scope: Scope, formData: FormData): Promise<void> {
    if (signOutDecision(pendingCount, formData.get("confirm") === "1") === "warn") {
      setWarning(scope);
      return;
    }
    setErrorKey(await signOutNow(scope));
  }

  if (warning !== null) {
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="text-body font-medium">
          {t("offline.signOutWarning", { count: pendingCount })}
        </p>
        {errorKey ? <ErrorNotice errorKey={errorKey} /> : null}
        <form action={(formData) => signOut(warning, formData)} className="contents">
          <input type="hidden" name="confirm" value="1" />
          <Button type="submit" variant="danger" wide>
            {t("offline.signOutAnyway")}
          </Button>
        </form>
        <Button type="button" variant="secondary" wide onClick={() => setWarning(null)}>
          {t("offline.signOutCancel")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {errorKey ? <ErrorNotice errorKey={errorKey} /> : null}
      <form action={(formData) => signOut("local", formData)}>
        <Button type="submit" variant="secondary" wide>
          {t("session.logout")}
        </Button>
      </form>
      {everywhere ? (
        <form
          action={(formData) => signOut("global", formData)}
          className="flex flex-col items-center gap-1"
        >
          <Button type="submit" variant="plain">
            {t("session.logoutEverywhere")}
          </Button>
          <p className="text-center text-subhead text-ink-2">
            {t("session.logoutEverywhereHint")}
          </p>
        </form>
      ) : null}
    </div>
  );
}

type SignOutQuestion =
  | { kind: "ask"; scope: Scope; count: number }
  | { kind: "failed"; scope: Scope; errorKey: CatalogKey };

/**
 * Signing out as a decision: `press(scope)` signs out at once, or first asks
 * in an alert (always for "everywhere"; for "here" when clock actions are
 * still queued on the device). When it does not work the alert says why and
 * offers to try again. Render `alert` outside any popover or panel the press
 * came from: that one is closed first, so the alert never stacks.
 */
export function useSignOut(queuedCount: () => Promise<number>) {
  // `id` makes every question its own alert: a failed second try has to open
  // again while the first alert is still closing.
  const [question, setQuestion] = useState<(SignOutQuestion & { id: number }) | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  // The pressed button is off while it runs and loses the focus: it gets it back
  // when the alert has closed.
  const pressed = useRef<Element | null>(null);
  const ask = (next: SignOutQuestion) =>
    setQuestion((current) => ({ ...next, id: (current?.id ?? 0) + 1 }));

  async function run(scope: Scope) {
    const errorKey = await signOutNow(scope);
    if (errorKey) ask({ kind: "failed", scope, errorKey });
  }

  function press(scope: Scope) {
    pressed.current = document.activeElement;
    startTransition(async () => {
      const count = await queuedCount();
      // "Overal afmelden" always asks first: it ends every session, also for
      // other employers (the session belongs to the login, not to one organization).
      if (scope === "global" || signOutDecision(count, false) === "warn") {
        ask({ kind: "ask", scope, count });
        return;
      }
      await run(scope);
    });
  }

  const everywhere = question?.scope === "global";
  const failed = question?.kind === "failed";
  const message =
    question?.kind === "failed"
      ? t(question.errorKey)
      : [
          everywhere ? t("session.logoutEverywhereMessage") : null,
          question && question.count > 0
            ? t("offline.signOutWarning", { count: question.count })
            : null,
        ]
          .filter(Boolean)
          .join(" ");

  // At the end of the page: the sidebar it was asked from is hidden in a narrow
  // window, and a hidden dialog would leave a page that reacts to nothing.
  const alert = question
    ? createPortal(
        <Alert
          key={question.id}
          open
          onClose={() => {
            setQuestion((current) => (current?.id === question.id ? null : current));
            // Not from the account menu: that one is closed, its button has the focus.
            if (pressed.current instanceof HTMLElement) {
              pressed.current.focus({ preventScroll: true });
            }
          }}
          title={
            failed
              ? t("session.logoutFailedTitle")
              : everywhere
                ? t("session.logoutEverywhere")
                : t("session.logout")
          }
          message={message}
          confirmLabel={
            failed
              ? t("errors.retry")
              : everywhere
                ? t("session.logoutEverywhere")
                : t("offline.signOutAnyway")
          }
          cancelLabel={t("offline.signOutCancel")}
          destructive={!failed}
          onConfirm={() => startTransition(() => run(question.scope))}
        />,
        document.body,
      )
    : null;

  return { pending, press, alert };
}

export interface SessionRowsProps {
  /** Reads how many actions are still queued, right when a row is pressed. */
  queuedCount: () => Promise<number>;
  /**
   * `buttons`: a headed section with two labelled buttons (Meer and
   * Instellingen). `rows` (the default): two rows in a list.
   */
  variant?: "rows" | "buttons";
  /** The section heading for `buttons`. */
  heading?: string;
}

/**
 * "Afmelden" and "Overal afmelden" as rows (the account menu) or buttons
 * (Meer and Instellingen). With actions still queued on the device, an alert
 * warns first.
 */
export function SessionRows({
  queuedCount,
  variant = "rows",
  heading,
}: SessionRowsProps) {
  const { pending, press, alert } = useSignOut(queuedCount);

  return (
    <>
      {variant === "buttons" ? (
        <section className="flex flex-col gap-3">
          {heading ? <h2 className="text-headline">{heading}</h2> : null}
          <div className="flex flex-col items-start gap-3">
            <Button
              variant="secondary"
              disabled={pending}
              loading={pending}
              onClick={() => press("local")}
            >
              {t("session.logout")}
            </Button>
            <Button variant="plain" disabled={pending} onClick={() => press("global")}>
              {t("session.logoutEverywhere")}
            </Button>
            <p className="text-subhead text-ink-2">
              {t("session.logoutEverywhereHint")}
            </p>
          </div>
        </section>
      ) : (
        <Section footer={t("session.logoutEverywhereHint")}>
          <Row
            icon={LogOut}
            title={t("session.logout")}
            disabled={pending}
            aria-busy={pending || undefined}
            onClick={() => press("local")}
          />
          <Row
            icon={MonitorSmartphone}
            title={t("session.logoutEverywhere")}
            disabled={pending}
            onClick={() => press("global")}
          />
        </Section>
      )}
      {alert}
    </>
  );
}
