import "server-only";

import { cookies } from "next/headers";

import { hasSessionCookie } from "./cookies";

/**
 * Whether this browser carries a Cloxa login, for a link on a public page. A hint and
 * nothing more: it reads no name, asks the database nothing and gives no access. Where
 * the link leads (`/start`) checks the login itself.
 */
export async function signedInHint(): Promise<boolean> {
  return hasSessionCookie((await cookies()).getAll().map((cookie) => cookie.name));
}
