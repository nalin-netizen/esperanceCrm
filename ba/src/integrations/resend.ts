import { Resend } from "resend";
import type { ReactElement } from "react";
import { getServerEnv } from "@ba/config";

export interface EmailSendResult {
  delivered: boolean;
  providerMessageId?: string;
  error?: string;
}

export async function sendTransactionalEmail(input: {
  to: string;
  subject: string;
  react: ReactElement;
  idempotencyKey: string;
}): Promise<EmailSendResult> {
  const env = getServerEnv();
  if (!env.RESEND_API_KEY) {
    return {
      delivered: false,
      error: "RESEND_API_KEY is not configured; queued in outbox."
    };
  }

  try {
    const resend = new Resend(env.RESEND_API_KEY);
    const response = await resend.emails.send(
      {
        from: env.EMAIL_FROM,
        to: input.to,
        subject: input.subject,
        react: input.react
      },
      { idempotencyKey: input.idempotencyKey }
    );

    if (response.error) {
      return { delivered: false, error: response.error.message };
    }

    return { delivered: true, providerMessageId: response.data?.id };
  } catch (err) {
    return {
      delivered: false,
      error: err instanceof Error ? err.message : "Unknown email delivery error"
    };
  }
}
