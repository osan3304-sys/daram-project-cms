import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  pbkdf2Sync,
  randomBytes,
  timingSafeEqual
} from "node:crypto";
import { getEnv } from "./http.js";
import { EncryptedSecret, HttpError } from "./types.js";

const PBKDF2_ITERATIONS = 120_000;
const CRED_ALG = "AES-256-CBC-HMAC-SHA256";

export function randomTokenHex(byteLen: number): string {
  return randomBytes(byteLen).toString("hex");
}

export function fixedTimeEqualsStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, "sha256");
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${salt.toString("base64")}$${derived.toString("base64")}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000) return false;
  const salt = Buffer.from(parts[2], "base64");
  const expected = Buffer.from(parts[3], "base64");
  const actual = pbkdf2Sync(password, salt, iterations, expected.length, "sha256");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(expected, actual);
}

function getMasterKey(): Buffer {
  const envKey = getEnv("DARAM_CREDENTIAL_KEY");
  if (!envKey) {
    throw new HttpError(
      500,
      "서버 암호화 키(DARAM_CREDENTIAL_KEY)가 설정되지 않았습니다.",
      "CONFIG_ERROR"
    );
  }
  return createHash("sha256").update(envKey, "utf8").digest();
}

export function getKeyVersion(): string {
  return getEnv("DARAM_CREDENTIAL_KEY_VERSION") || "v1";
}

function deriveSubkeys(masterKey: Buffer, keyVersion: string): { encKey: Buffer; macKey: Buffer } {
  const encKey = createHmac("sha256", masterKey).update(`daram-cms:enc:${keyVersion}`, "utf8").digest();
  const macKey = createHmac("sha256", masterKey).update(`daram-cms:mac:${keyVersion}`, "utf8").digest();
  return { encKey, macKey };
}

// Authenticated Encryption: AES-256-CBC + HMAC-SHA256 (Encrypt-then-MAC, format-compatible with local C# server)
export function encryptSecret(plaintext: string): EncryptedSecret | null {
  if (!plaintext) return null;
  const keyVersion = getKeyVersion();
  const { encKey, macKey } = deriveSubkeys(getMasterKey(), keyVersion);
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-cbc", encKey, iv);
  const cipherBuf = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);

  const ivB64 = iv.toString("base64");
  const ctB64 = cipherBuf.toString("base64");
  const macInput = `${keyVersion}|${CRED_ALG}|${ivB64}|${ctB64}`;
  const tag = createHmac("sha256", macKey).update(macInput, "utf8").digest("base64");

  return {
    ciphertext: ctB64,
    iv: ivB64,
    tag,
    alg: CRED_ALG,
    keyVersion
  };
}

export function decryptCipherParts(
  ciphertext: string | null,
  ivB64: string | null,
  tagB64: string | null,
  alg: string | null,
  keyVersion: string | null
): string {
  if (!ciphertext || !ivB64 || !tagB64) return "";
  const ver = keyVersion || getKeyVersion();
  const effectiveAlg = alg || CRED_ALG;
  const { encKey, macKey } = deriveSubkeys(getMasterKey(), ver);

  const macPayload = `${ver}|${effectiveAlg}|${ivB64}|${ciphertext}`;
  const expectedTag = createHmac("sha256", macKey).update(macPayload, "utf8").digest();
  const actualTag = Buffer.from(tagB64, "base64");
  if (expectedTag.length !== actualTag.length || !timingSafeEqual(expectedTag, actualTag)) {
    throw new HttpError(500, "자격증명 복호화 무결성 검증에 실패했습니다.", "DECRYPT_FAILED");
  }

  const iv = Buffer.from(ivB64, "base64");
  const decipher = createDecipheriv("aes-256-cbc", encKey, iv);
  const plainBuf = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final()
  ]);
  return plainBuf.toString("utf8");
}
