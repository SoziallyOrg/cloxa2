/**
 * The error of a refused RPC, apart from the wrappers in ./rpc: client code
 * that only needs `instanceof` imports "@cloxa/db/errors" and does not pull zod
 * and every input schema into the browser.
 */

/** A refused RPC. `message` is the database's machine code, e.g. `invalid_transition`. */
export class RpcError extends Error {
  readonly rpc: string;
  /** SQLSTATE, e.g. `42501` (not authorized), `22023` (invalid input), `P0001` (rule). */
  readonly code: string;
  readonly details: string | null;

  constructor(
    rpc: string,
    error: { message: string; code: string; details?: string | null },
  ) {
    super(error.message);
    this.name = "RpcError";
    this.rpc = rpc;
    this.code = error.code;
    this.details = error.details ?? null;
  }
}
