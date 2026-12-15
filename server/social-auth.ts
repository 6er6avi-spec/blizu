import {
  createHash,
  createHmac,
  createPublicKey,
  timingSafeEqual,
  verify as verifySignature,
} from "node:crypto";

export type TelegramIdentity = {
  id: string;
  name: string;
  username: string;
};

export function verifyTelegramLoginData(
  input: Record<string, unknown>,
  botToken: string,
  nowMs = Date.now(),
): TelegramIdentity {
  const hash = typeof input.hash === "string" ? input.hash : "";
  const authDate = Number(input.auth_date);
  const id = String(input.id ?? "");
  const firstName = typeof input.first_name === "string" ? input.first_name.trim() : "";
  const lastName = typeof input.last_name === "string" ? input.last_name.trim() : "";
  const username = typeof input.username === "string" ? input.username : "";
  const age = Math.floor(nowMs / 1000) - authDate;
  if (
    !/^[a-f0-9]{64}$/i.test(hash) ||
    !/^\d{1,20}$/.test(id) ||
    !firstName ||
    !Number.isInteger(authDate) ||
    age < -30 ||
    age > 86400
  ) throw new Error("Invalid Telegram login payload.");
  const checkString = Object.entries(input)
    .filter(([key, value]) => key !== "hash" && key !== "state" && typeof value === "string")
    .map(([key, value]) => [key, String(value)] as const)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = createHash("sha256").update(botToken).digest();
  const expected = createHmac("sha256", secret).update(checkString).digest();
  const actual = Buffer.from(hash, "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw new Error("Invalid Telegram signature.");
  return {
    id,
    name: [firstName, lastName].filter(Boolean).join(" ").slice(0, 80),
    username,
  };
}

export type GoogleIdentity = {
  sub: string;
  email: string;
  name: string;
};

export async function verifyGoogleIdToken(
  token: string,
  audience: string,
  nonce: string,
  fetcher: typeof fetch = fetch,
): Promise<GoogleIdentity> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed Google ID token.");
  const [encodedHeader, encodedClaims, encodedSignature] = parts;
  const header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString("utf8")) as {
    alg?: string;
    kid?: string;
  };
  const claims = JSON.parse(Buffer.from(encodedClaims, "base64url").toString("utf8")) as {
    iss?: string;
    aud?: string | string[];
    azp?: string;
    exp?: number;
    iat?: number;
    nonce?: string;
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  if (header.alg !== "RS256" || !header.kid) throw new Error("Unsupported Google token.");
  const response = await fetcher("https://www.googleapis.com/oauth2/v3/certs", {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Google signing keys are unavailable.");
  const jwks = await response.json() as { keys?: (JsonWebKey & { kid?: string; alg?: string; use?: string })[] };
  const jwk = jwks.keys?.find((key) => key.kid === header.kid && key.kty === "RSA");
  if (!jwk) throw new Error("Google signing key was not found.");
  const key = createPublicKey({ key: jwk as unknown as Record<string, unknown>, format: "jwk" });
  const valid = verifySignature(
    "RSA-SHA256",
    Buffer.from(`${encodedHeader}.${encodedClaims}`),
    key,
    Buffer.from(encodedSignature, "base64url"),
  );
  const now = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    !valid ||
    !["accounts.google.com", "https://accounts.google.com"].includes(claims.iss ?? "") ||
    !audiences.includes(audience) ||
    (audiences.length > 1 && claims.azp !== audience) ||
    (claims.azp !== undefined && claims.azp !== audience) ||
    !Number.isFinite(claims.exp) ||
    Number(claims.exp) <= now ||
    !Number.isFinite(claims.iat) ||
    Number(claims.iat) > now + 60 ||
    claims.nonce !== nonce ||
    !claims.sub ||
    !claims.email ||
    claims.email_verified !== true
  ) throw new Error("Google identity verification failed.");
  return {
    sub: claims.sub,
    email: claims.email.toLowerCase(),
    name: (claims.name ?? "Google user").trim().slice(0, 80) || "Google user",
  };
}

export function safeTextEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
