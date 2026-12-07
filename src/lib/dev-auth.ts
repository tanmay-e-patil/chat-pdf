import { createHmac, timingSafeEqual } from "crypto";
import { isDevAuthEnabled, type EnvMap } from "./dev-mode";

export const DEV_AUTH_COOKIE = "chatpdf_dev_session";
export const DEFAULT_DEV_EMAIL = "dev@chatpdf.local";
export const DEFAULT_DEV_PASSWORD = "chatpdf-dev-pass";
export const DEFAULT_DEV_USER_ID = "user_dev_chatpdf";

export type DevCredentials = {
  email: string;
  password: string;
  userId: string;
};

export function getDevCredentials(
  envMap: EnvMap = process.env,
): DevCredentials {
  return {
    email: envMap.DEV_AUTH_EMAIL?.trim() || DEFAULT_DEV_EMAIL,
    password: envMap.DEV_AUTH_PASSWORD?.trim() || DEFAULT_DEV_PASSWORD,
    userId: envMap.DEV_AUTH_USER_ID?.trim() || DEFAULT_DEV_USER_ID,
  };
}

function signingKey(envMap: EnvMap = process.env): string {
  const creds = getDevCredentials(envMap);
  return `chatpdf-dev-session-v1:${creds.userId}:${creds.password}`;
}

export function createDevSessionToken(
  userId: string,
  envMap: EnvMap = process.env,
): string {
  const sig = createHmac("sha256", signingKey(envMap))
    .update(userId)
    .digest("hex");
  return `${userId}.${sig}`;
}

export function verifyDevSessionToken(
  token: string | undefined | null,
  envMap: EnvMap = process.env,
): string | null {
  if (!isDevAuthEnabled(envMap) || !token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const userId = token.slice(0, dot);
  const expected = createDevSessionToken(userId, envMap);
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return userId;
}

export function verifyDevCredentials(
  email: string,
  password: string,
  envMap: EnvMap = process.env,
): DevCredentials | null {
  if (!isDevAuthEnabled(envMap)) return null;
  const creds = getDevCredentials(envMap);
  const normalizedEmail = email.trim().toLowerCase();
  const expectedEmail = creds.email.trim().toLowerCase();
  const emailBuf = Buffer.from(normalizedEmail);
  const expectedEmailBuf = Buffer.from(expectedEmail);
  const passBuf = Buffer.from(password);
  const expectedPassBuf = Buffer.from(creds.password);

  if (
    emailBuf.length !== expectedEmailBuf.length ||
    !timingSafeEqual(emailBuf, expectedEmailBuf)
  ) {
    return null;
  }
  if (
    passBuf.length !== expectedPassBuf.length ||
    !timingSafeEqual(passBuf, expectedPassBuf)
  ) {
    return null;
  }
  return creds;
}
