import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, generateSecret, hotp, otpauthUrl, totp, verifyTotp } from "../src/services/totp.js";

// RFC 4226 Appendix D — the standard reference test vectors for HOTP with
// the ASCII secret "12345678901234567890", counters 0 through 9.
const RFC4226_SECRET = Buffer.from("12345678901234567890", "ascii");
const RFC4226_CODES = [
  "755224",
  "287082",
  "359152",
  "969429",
  "338314",
  "254676",
  "287922",
  "162583",
  "399871",
  "520489",
];

describe("totp", () => {
  it("matches every RFC 4226 Appendix D test vector", () => {
    RFC4226_CODES.forEach((expected, counter) => {
      expect(hotp(RFC4226_SECRET, counter)).toBe(expected);
    });
  });

  it("base32 round-trips arbitrary bytes", () => {
    for (const input of [RFC4226_SECRET, Buffer.from([0]), Buffer.from([255, 254, 253]), Buffer.alloc(20, 7)]) {
      expect(base32Decode(base32Encode(input))).toEqual(input);
    }
  });

  it("generateSecret produces a base32 string that round-trips to 20 bytes", () => {
    const secret = generateSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(base32Decode(secret)).toHaveLength(20);
    // Two calls should (overwhelmingly likely) produce different secrets.
    expect(generateSecret()).not.toBe(secret);
  });

  it("totp()/verifyTotp() agree at the same instant, and reject a wrong code", () => {
    const secret = generateSecret();
    const now = Date.now();
    const code = totp(secret, now);
    expect(verifyTotp(secret, code, now)).toBe(true);
    expect(verifyTotp(secret, "000000", now)).toBe(code === "000000");
    expect(verifyTotp(secret, "not-a-code", now)).toBe(false);
  });

  it("verifyTotp tolerates one 30s step of clock drift either way, but not two", () => {
    const secret = generateSecret();
    const now = Date.now();
    const code = totp(secret, now);

    expect(verifyTotp(secret, code, now + 30_000)).toBe(true);
    expect(verifyTotp(secret, code, now - 30_000)).toBe(true);
    expect(verifyTotp(secret, code, now + 90_000)).toBe(false);
  });

  it("otpauthUrl embeds the secret, account name, and this app's issuer", () => {
    const secret = generateSecret();
    const url = otpauthUrl(secret, "admin");
    expect(url).toContain("otpauth://totp/");
    expect(url).toContain(encodeURIComponent("Siris Engineering Archive:admin"));
    expect(url).toContain(`secret=${secret}`);
    expect(url).toContain("issuer=Siris");
  });
});
