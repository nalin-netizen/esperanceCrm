import crypto from "node:crypto";

const PREFIX = "v1:";

function resolveVaultKey(): Buffer {
  const raw = process.env.EOS_BANK_ENCRYPTION_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!raw) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Server encryption key material (EOS_BANK_ENCRYPTION_KEY or service key) is missing.");
    }
    return crypto.createHash("sha256").update("eos-local-dev-vault-key-only").digest();
  }
  return crypto.createHash("sha256").update(`eos-vault-v1:${raw}`).digest();
}

export function encryptSensitiveValue(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) return "";
  const key = resolveVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${authTag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptSensitiveValue(cipherPayload: string | null | undefined): string | null {
  if (!cipherPayload || !cipherPayload.startsWith(PREFIX)) return null;
  const parts = cipherPayload.slice(PREFIX.length).split(":");
  if (parts.length !== 3) return null;
  const [ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) return null;
  try {
    const key = resolveVaultKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}

export function maskAccountNumber(last4: string | null | undefined): string {
  if (!last4) return "Not recorded";
  return `•••• •••• ${String(last4).slice(-4)}`;
}

export function maskPanNumber(pan: string | null | undefined): string {
  const clean = (pan ?? "").trim().toUpperCase();
  if (!clean) return "Not recorded";
  if (clean.length < 6) return "••••";
  return `${clean.slice(0, 2)}••••${clean.slice(-2)}`;
}
