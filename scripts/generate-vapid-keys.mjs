import { generateKeyPairSync } from "node:crypto";

const { privateKey, publicKey } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
  publicKeyEncoding: { type: "spki", format: "der" },
  privateKeyEncoding: { type: "pkcs8", format: "der" },
});
const { publicKey: jwkPublic, privateKey: jwkPrivate } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
});
const pub = jwkPublic.export({ format: "jwk" });
const priv = jwkPrivate.export({ format: "jwk" });
const publicBytes = Buffer.concat([
  Buffer.from([4]),
  Buffer.from(pub.x, "base64url"),
  Buffer.from(pub.y, "base64url"),
]);
console.log(`VAPID_PUBLIC_KEY=${publicBytes.toString("base64url")}`);
console.log(`VAPID_PRIVATE_KEY=${priv.d}`);
console.log("VAPID_SUBJECT=mailto:admin@blizu.club");
void privateKey; void publicKey;
