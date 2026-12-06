import { timingSafeEqual } from 'node:crypto';

export function isAuthorizedBearer(
  authorizationHeader: string | undefined,
  expectedToken: string | undefined,
): boolean {
  if (!authorizationHeader || !expectedToken) return false;
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader);
  if (!match) return false;
  const supplied = Buffer.from(match[1], 'utf8');
  const expected = Buffer.from(expectedToken, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function redactSecrets(input: string): string {
  return input
    .replace(/(authorization\s*:\s*bearer\s+)\S+/gi, '$1[REDACTED]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\be2b_[A-Za-z0-9_-]+\b/g, '[REDACTED_E2B_KEY]');
}

export function safeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return redactSecrets(raw).slice(0, 2_000);
}
