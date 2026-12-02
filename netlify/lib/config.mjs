// Konfigurasi tampilan & format kenalan, satu set per server Discord (disimpan di Netlify Blobs).
import * as store from "./store.mjs";

export const MAX_FORM_FIELDS = 5; // batas Discord untuk modal
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // batas payload Netlify Functions ~6 MB

export const DEFAULTS = {
  channels: { intro: "" },
  roles: { member: "" },
  panel: {
    color: "#D8B4FE",
    title: "୨୧ LET'S INTRODUCE YOURSELF! ୨୧",
    description:
      "🌷 Selamat datang di {server}!\n\nSebelum mulai berinteraksi, yuk kenalan dulu!\n\nIsi formulir melalui tombol di bawah ini:\n\n{fields}\n\nSetelah formulir berhasil dikirim, akses chat akan terbuka!",
    footer: "Thank you for introducing yourself ♡",
    thumbnail: "none",
    thumbnailFile: null,
    image: null,
    buttonLabel: "Mulai Perkenalan",
    buttonEmoji: "🌸",
    buttonStyle: "Primary", // Primary | Secondary | Success | Danger
    modalTitle: "🌸 Form Perkenalan"
  },
  form: {
    fields: [
      { label: "Nama panggilan", placeholder: "Nama yang ingin dipanggil...", style: "short", required: true, maxLength: 50, inline: false, quote: false },
      { label: "Gender diri", placeholder: "Gender kamu...", style: "short", required: true, maxLength: 40, inline: false, quote: false },
      { label: "Nama panggung (opsional)", placeholder: "Boleh dikosongkan...", style: "short", required: false, maxLength: 50, inline: false, quote: false },
      { label: "Quotes diri", placeholder: "Tuliskan quotes tentang dirimu...", style: "paragraph", required: true, maxLength: 300, inline: false, quote: true }
    ]
  },
  result: {
    color: "#D8B4FE",
    title: "🌷 NEW MEMBER INTRODUCTION",
    description: "Perkenalkan, {user} telah bergabung!\n\nYuk, sambut member baru kita! ♡",
    footer: "Welcome to our little community ♡",
    thumbnail: "avatar",
    thumbnailFile: null,
    image: null,
    fieldPrefix: "୨୧",
    emptyText: "Tidak diisi",
    timestamp: true,
    successMessage:
      "🌸 Perkenalan berhasil dikirim!\n\nSelamat! Akses chat server sekarang sudah terbuka. Have fun and enjoy your stay! ♡",
    alreadyMessage: "Kamu sudah menyelesaikan perkenalan. Selamat mengobrol! ♡"
  }
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const clip = (v, n) => String(v ?? "").slice(0, n);
const FILE_RE = /^[a-z0-9_-]+\.(png|jpg|gif|webp)$/i;
const clone = (o) => JSON.parse(JSON.stringify(o));

// Gabungkan data tersimpan dengan default agar key baru selalu ada.
function merge(base, extra) {
  if (Array.isArray(base)) return Array.isArray(extra) ? extra : base;
  if (base && typeof base === "object") {
    const out = {};
    for (const k of Object.keys(base)) {
      out[k] = extra && k in extra ? merge(base[k], extra[k]) : clone(base[k]);
    }
    return out;
  }
  return extra === undefined ? base : extra;
}

// Bersihkan input dari dashboard: batasi panjang, validasi warna, dll.
async function sanitize(guildId, input) {
  const c = merge(DEFAULTS, input || {});
  const out = clone(c);

  out.channels = { intro: clip(c.channels.intro, 30) };
  out.roles = { member: clip(c.roles.member, 30) };

  for (const k of ["panel", "result"]) {
    const e = out[k];
    e.color = HEX.test(c[k].color) ? c[k].color : DEFAULTS[k].color;
    e.title = clip(c[k].title, 256);
    e.description = clip(c[k].description, 4000);
    e.footer = clip(c[k].footer, 2048);
    e.thumbnail = ["avatar", "none", "custom"].includes(c[k].thumbnail) ? c[k].thumbnail : "none";
    // Nama file hanya boleh dari gambar yang memang tersimpan untuk server ini.
    for (const f of ["thumbnailFile", "image"]) {
      const name = c[k][f];
      e[f] = name && FILE_RE.test(name) && (await store.hasImage(guildId, name)) ? name : null;
    }
    if (e.thumbnail === "custom" && !e.thumbnailFile) e.thumbnail = "none";
  }

  const p = out.panel;
  p.buttonLabel = clip(c.panel.buttonLabel, 80) || "Mulai Perkenalan";
  p.buttonEmoji = clip(c.panel.buttonEmoji, 64);
  p.buttonStyle = ["Primary", "Secondary", "Success", "Danger"].includes(c.panel.buttonStyle) ? c.panel.buttonStyle : "Primary";
  p.modalTitle = clip(c.panel.modalTitle, 45) || "Form Perkenalan";

  const fields = Array.isArray(c.form.fields) ? c.form.fields.slice(0, MAX_FORM_FIELDS) : [];
  out.form.fields = fields
    .map((f) => {
      const style = f.style === "paragraph" ? "paragraph" : "short";
      let max = parseInt(f.maxLength, 10);
      if (!Number.isFinite(max)) max = style === "paragraph" ? 300 : 50;
      max = Math.min(Math.max(max, 1), style === "paragraph" ? 1000 : 200);
      return {
        label: clip(f.label, 45).trim(),
        placeholder: clip(f.placeholder, 100),
        style,
        required: !!f.required,
        maxLength: max,
        inline: !!f.inline,
        quote: !!f.quote
      };
    })
    .filter((f) => f.label);
  if (out.form.fields.length === 0) out.form.fields = clone(DEFAULTS.form.fields).slice(0, 1);

  const r = out.result;
  r.fieldPrefix = clip(c.result.fieldPrefix, 10);
  r.emptyText = clip(c.result.emptyText, 100) || "-";
  r.timestamp = !!c.result.timestamp;
  r.successMessage = clip(c.result.successMessage, 1900);
  r.alreadyMessage = clip(c.result.alreadyMessage, 1900);
  return out;
}

export async function load(guildId) {
  const saved = (await store.getConfigJson(guildId)) || {};
  return merge(DEFAULTS, saved);
}

export async function save(guildId, input) {
  const next = await sanitize(guildId, input);
  await store.setConfigJson(guildId, next);
  return next;
}

// --- Upload gambar ---
function detectImage(buf) {
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length > 6 && buf.subarray(0, 3).toString() === "GIF") return "gif";
  if (buf.length > 12 && buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return "webp";
  return null;
}

const SECTIONS = ["panel", "result"];
const SLOTS = ["image", "thumbnailFile"];
const MIME = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

export async function saveImage(guildId, section, slot, buf) {
  if (!SECTIONS.includes(section) || !SLOTS.includes(slot)) throw new Error("Slot tidak valid");
  if (buf.length > MAX_IMAGE_BYTES) throw new Error("Gambar maksimal 4 MB");
  const ext = detectImage(buf);
  if (!ext) throw new Error("Format harus PNG, JPG, GIF, atau WEBP");
  const cfg = await load(guildId);
  if (cfg[section][slot]) await store.delImage(guildId, cfg[section][slot]);
  const name = `${section}-${slot === "image" ? "banner" : "thumb"}-${Date.now()}.${ext}`;
  await store.putImage(guildId, name, MIME[ext], buf);
  cfg[section][slot] = name;
  if (slot === "thumbnailFile") cfg[section].thumbnail = "custom";
  return save(guildId, cfg);
}

export async function deleteImage(guildId, section, slot) {
  if (!SECTIONS.includes(section) || !SLOTS.includes(slot)) throw new Error("Slot tidak valid");
  const cfg = await load(guildId);
  if (cfg[section][slot]) await store.delImage(guildId, cfg[section][slot]);
  cfg[section][slot] = null;
  if (slot === "thumbnailFile" && cfg[section].thumbnail === "custom") cfg[section].thumbnail = "none";
  return save(guildId, cfg);
}

export async function getImage(guildId, name) {
  if (!name || !FILE_RE.test(name)) return null;
  return store.getImage(guildId, name);
}
