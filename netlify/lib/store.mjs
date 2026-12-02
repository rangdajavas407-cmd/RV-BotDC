// Penyimpanan di Netlify Blobs (gratis, tanpa kartu). Tidak ada server/disk yang perlu dijaga.
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

const st = (name) => getStore({ name, consistency: "strong" });
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const toArrayBuffer = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

export async function getConfigJson(guildId) {
  return (await st("configs").get(guildId, { type: "json" })) ?? null;
}
export async function setConfigJson(guildId, obj) {
  await st("configs").setJSON(guildId, obj);
}

export async function getImage(guildId, name) {
  const r = await st("images").getWithMetadata(`${guildId}/${name}`, { type: "arrayBuffer" });
  return r ? { mime: r.metadata?.mime || "application/octet-stream", data: Buffer.from(r.data) } : null;
}
export async function hasImage(guildId, name) {
  return !!(await st("images").getMetadata(`${guildId}/${name}`));
}
export async function putImage(guildId, name, mime, buf) {
  await st("images").set(`${guildId}/${name}`, toArrayBuffer(buf), { metadata: { mime } });
}
export async function delImage(guildId, name) {
  await st("images").delete(`${guildId}/${name}`);
}

// Sesi login dashboard: id acak di cookie, yang disimpan hanya hash-nya.
export async function createSession(data, ttlMs) {
  const id = crypto.randomBytes(32).toString("base64url");
  await st("sessions").setJSON(sha(id), { ...data, expires: Date.now() + ttlMs });
  return id;
}
export async function getSession(id) {
  if (!id) return null;
  const row = await st("sessions").get(sha(id), { type: "json" });
  if (!row || row.expires < Date.now()) return null;
  return row;
}
export async function deleteSession(id) {
  if (id) await st("sessions").delete(sha(id));
}

export async function getFlag(key) {
  return !!(await st("meta").get(key));
}
export async function setFlag(key) {
  await st("meta").set(key, "1");
}
