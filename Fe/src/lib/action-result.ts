/**
 * Result envelope for server actions.
 *
 * Next.js replaces the message of any error THROWN from a server action with a
 * generic one in production builds, so a form could never show "Deal title is
 * required" — only "An error occurred in the Server Components render". Expected
 * failures (AppError) are therefore RETURNED as values; unexpected ones still
 * throw and get the generic message.
 *
 * This module is imported by client components: keep it free of server-only
 * imports (the wrapper that builds results lives in `server-action.ts`).
 */
export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string } };

export const DEFAULT_ACTION_TIMEOUT_MS = 30_000;

export class ActionError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message);
    this.name = "ActionError";
  }
}

/**
 * Awaits a server action, returning its data or throwing an `ActionError`
 * whose message is safe to show in a toast:
 * - expected failures carry the service's own message;
 * - a request that takes longer than `timeoutMs` stops waiting (the server may
 *   still finish, so the message tells the user to check before retrying);
 * - network failures get a connection message instead of "Failed to fetch".
 */
export async function callAction<T>(
  pending: Promise<ActionResult<T>>,
  { timeoutMs = DEFAULT_ACTION_TIMEOUT_MS }: { timeoutMs?: number } = {}
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new ActionError(
            "This is taking longer than expected. Refresh the page to check whether it went through before trying again.",
            "TIMEOUT"
          )
        ),
      timeoutMs
    );
  });

  let result: ActionResult<T>;
  try {
    result = await Promise.race([pending, timeout]);
  } catch (err) {
    if (err instanceof ActionError) throw err;
    if (isNetworkError(err)) {
      throw new ActionError("Couldn't reach the server. Check your connection and try again.", "NETWORK");
    }
    // Unexpected server error: production redacts the message, so use our own.
    throw new ActionError(
      process.env.NODE_ENV === "production" || !(err instanceof Error)
        ? "Something went wrong. Please try again."
        : err.message,
      "UNEXPECTED"
    );
  } finally {
    clearTimeout(timer);
  }

  if (!result.ok) throw new ActionError(result.error.message, result.error.code);
  return result.data;
}

function isNetworkError(err: unknown): boolean {
  return err instanceof TypeError && /fetch|network|load failed/i.test(err.message);
}
