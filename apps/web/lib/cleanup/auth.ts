import { timingSafeEqual } from "node:crypto";

/**
 * Validates the cleanup cron shared secret from an Authorization Bearer header.
 * Returns false when the secret is unset, the header is missing, or lengths differ.
 */
export function verifyCleanupBearerToken(
  authorizationHeader: string | null,
  expectedSecret = process.env.CLEANUP_CRON_SECRET,
): boolean {
  if (!expectedSecret || !authorizationHeader) return false;

  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  if (!match?.[1]) return false;

  const provided = match[1];
  const expectedBuffer = Buffer.from(expectedSecret);
  const providedBuffer = Buffer.from(provided);
  if (expectedBuffer.length !== providedBuffer.length) return false;

  return timingSafeEqual(expectedBuffer, providedBuffer);
}
