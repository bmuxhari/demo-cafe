/* Web Push without a library: signs each request with the site's own key (VAPID, RFC 8292)
   and encrypts the message for the customer's browser (aes128gcm, RFC 8291). */
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from "node:crypto";

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const unb64u = (s) => Buffer.from(String(s), "base64url");

/* the browser push services; a subscription pointing anywhere else is refused */
const PUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "push.apple.com", "notify.windows.com"];
export function pushHostOk(endpoint, dev = false) {
  try {
    const u = new URL(endpoint);
    if (dev && u.protocol === "http:" && u.hostname === "127.0.0.1") return true; // the local test receiver
    return u.protocol === "https:" && PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith("." + h));
  } catch { return false; }
}

/* one key pair for the site, made the first time and kept with the data */
export function makeKeys() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return privateKey.export({ format: "jwk" });
}
/* the key from VAPID_PRIVATE_KEY: its private part, base64url. The public part is worked out from it. */
export function keysFrom(d) {
  const ecdh = createECDH("prime256v1"); ecdh.setPrivateKey(unb64u(d));
  const pub = ecdh.getPublicKey();
  return { kty: "EC", crv: "P-256", d: b64u(unb64u(d)), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) };
}
export const publicKeyOf = (jwk) => b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)]));

function vapidHeader(endpoint, jwk, subject) {
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key: createPrivateKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${publicKeyOf(jwk)}`;
}

export function encrypt(sub, text) {
  const uaPublic = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const ecdh = createECDH("prime256v1"); ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey(), shared = ecdh.computeSecret(uaPublic), salt = randomBytes(16);
  const ikm = hkdfSync("sha256", shared, auth, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32);
  const key = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  const sealed = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const size = Buffer.alloc(4); size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([asPublic.length]), asPublic, sealed]);
}

/* sends one message; answers "gone" when the browser has dropped the subscription */
export async function sendPush(sub, message, jwk, subject) {
  const r = await fetch(sub.endpoint, {
    method: "POST", signal: AbortSignal.timeout(10_000),
    headers: { TTL: "3600", Urgency: "high", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", Authorization: vapidHeader(sub.endpoint, jwk, subject) },
    body: encrypt(sub, JSON.stringify(message)),
  });
  return r.status === 404 || r.status === 410 ? "gone" : r.ok ? "sent" : "failed";
}
