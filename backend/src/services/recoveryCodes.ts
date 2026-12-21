import { randomInt } from "node:crypto";
import { prisma } from "../db.js";
import { hashSessionToken } from "./passwordAuth.js";

const COUNT = 10;
const ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz"; // no 0/o, 1/i/l to misread

const normalize = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Replaces a user's recovery codes and returns the new ones, like "k7mp-3xqe-9hwt" (59 bits, so a plain hash is enough to store). */
export async function newRecoveryCodes(userId: string): Promise<string[]> {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  const codes = Array.from({ length: COUNT }, () => `${part()}-${part()}-${part()}`);
  await prisma.$transaction([
    prisma.recoveryCode.deleteMany({ where: { userId } }),
    prisma.recoveryCode.createMany({ data: codes.map((c) => ({ userId, codeHash: hashSessionToken(normalize(c)) })) }),
  ]);
  return codes;
}

/** Spends a recovery code. One statement, so the same code can't be used twice at once. */
export async function useRecoveryCode(userId: string, code: string): Promise<boolean> {
  const { count } = await prisma.recoveryCode.updateMany({
    where: { userId, codeHash: hashSessionToken(normalize(code)), usedAt: null },
    data: { usedAt: new Date() },
  });
  return count === 1;
}

export const recoveryCodesLeft = (userId: string) => prisma.recoveryCode.count({ where: { userId, usedAt: null } });
