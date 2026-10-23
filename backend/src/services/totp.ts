import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * RFC 4226 (HOTP) / RFC 6238 (TOTP) implemented directly against Node's
 * built-in `crypto` — no new dependency for what's ~80 lines of well-specified
 * math. Matches every standard authenticator app (Google/Microsoft
 * Authenticator, 1Password, Authy, etc.): SHA-1, 6 digits, 30-second step,
 * the same defaults they all assume when an app doesn't say otherwise.
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
const DIGITS = 6;

/** RFC 4648 base32 (no padding, uppercase) — how a TOTP secret is shown/typed into an authenticator app. */
export function base32Encode(bytes: Buffer): string {
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i < bits.length; i += 5) {
    const chunk = bits.slice(i, i + 5).padEnd(5, "0");
    out += BASE32_ALPHABET[parseInt(chunk, 2)];
  }
  return out;
}

export function base32Decode(encoded: string): Buffer {
  const clean = encoded.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = "";
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) continue;
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

/** Generates a fresh random secret (160 bits — the length RFC 4226 recommends), base32-encoded for display/storage. */
export function generateSecret(): string {
  return base32Encode(randomBytes(20));
}

/** RFC 4226 HOTP: an HMAC-SHA1-based one-time code for a given counter value. */
export function hotp(secret: Buffer, counter: number, digits = DIGITS): string {
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));

  const hmac = createHmac("sha1", secret).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);

  return String(binCode % 10 ** digits).padStart(digits, "0");
}

/** RFC 6238 TOTP: the HOTP code for the current (or given) 30-second time step. */
export function totp(secretBase32: string, time: number = Date.now()): string {
  const counter = Math.floor(time / 1000 / STEP_SECONDS);
  return hotp(base32Decode(secretBase32), counter);
}

/**
 * Checks a user-entered code against the current time step and one step
 * either side (±30s), to tolerate normal clock drift between the server and
 * the phone generating the code — the same tolerance window every mainstream
 * authenticator/verifier implementation uses.
 */
export function verifyTotp(secretBase32: string, code: string, time: number = Date.now(), window = 1): boolean {
  const trimmed = code.trim();
  if (!/^\d{6}$/.test(trimmed)) return false;

  const secret = base32Decode(secretBase32);
  const counter = Math.floor(time / 1000 / STEP_SECONDS);
  for (let delta = -window; delta <= window; delta++) {
    const candidate = hotp(secret, counter + delta);
    if (timingSafeEqual(Buffer.from(candidate), Buffer.from(trimmed))) return true;
  }
  return false;
}

/** The otpauth:// URI an authenticator app's "scan or enter a setup key" screen expects. */
export function otpauthUrl(secretBase32: string, accountName: string): string {
  const issuer = "Siris Engineering Archive";
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
