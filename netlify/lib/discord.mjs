// Klien REST Discord (tanpa discord.js, tanpa koneksi gateway) + semua aksi bot.
import crypto from "node:crypto";
import * as C from "./config.mjs";
import * as store from "./store.mjs";
import { buildEmbed } from "./embeds.mjs";

const API = "https://discord.com/api/v10";

export const P = {
  ADMIN: 1n << 3n,
  MANAGE_CHANNELS: 1n << 4n,
  MANAGE_GUILD: 1n << 5n,
  VIEW: 1n << 10n,
  SEND: 1n << 11n,
  EMBED: 1n << 14n,
  ATTACH: 1n << 15n,
  HISTORY: 1n << 16n,
  MANAGE_ROLES: 1n << 28n
};
const ALL_PERMS = (1n << 64n) - 1n;

const clientId = () => process.env.CLIENT_ID;

export class DiscordError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function friendly(status, code, fallback) {
  if (code === 50013) return "Bot kekurangan izin. Pastikan role bot berada di atas role Member (Server Settings → Roles) dan bot boleh mengirim pesan di channel tujuan.";
  if (code === 50001 || code === 10004 || code === 10007) return "Bot belum ada di server ini atau tidak punya akses. Undang bot dulu.";
  if (code === 10003) return "Channel tidak ditemukan.";
  if (code === 10011) return "Role tidak ditemukan.";
  return `Discord menolak permintaan (${status}${fallback ? ": " + fallback : ""}).`;
}

async function call(method, path, { json, form, reason } = {}, retry = true) {
  const headers = {
    Authorization: `Bot ${process.env.TOKEN}`,
    "User-Agent": "DiscordBot (kenalan-bot-netlify, 3.0)"
  };
  let body;
  if (form) body = form;
  else if (json !== undefined) {
    body = JSON.stringify(json);
    headers["Content-Type"] = "application/json";
  }
  if (reason) headers["X-Audit-Log-Reason"] = encodeURIComponent(reason);

  const res = await fetch(API + path, { method, headers, body });
  if (res.status === 429 && retry) {
    const d = await res.json().catch(() => ({}));
    await new Promise((r) => setTimeout(r, Math.min((d.retry_after || 1) * 1000, 1500)));
    return call(method, path, { json, form, reason }, false);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new DiscordError(friendly(res.status, data.code, data.message), res.status, data.code);
  return data;
}

/* ---------- Verifikasi tanda tangan interaksi (Ed25519) ---------- */

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function verifySignature(rawBody, signature, timestamp) {
  try {
    const pk = process.env.PUBLIC_KEY;
    if (!pk || !signature || !timestamp) return false;
    const key = crypto.createPublicKey({
      key: Buffer.concat([SPKI_PREFIX, Buffer.from(pk, "hex")]),
      format: "der",
      type: "spki"
    });
    return crypto.verify(null, Buffer.from(timestamp + rawBody), key, Buffer.from(signature, "hex"));
  } catch {
    return false;
  }
}

/* ---------- Util ---------- */

export function inviteUrl(guildId) {
  const perms =
    P.VIEW | P.SEND | P.EMBED | P.ATTACH | P.HISTORY | P.MANAGE_ROLES | P.MANAGE_CHANNELS;
  return (
    `https://discord.com/oauth2/authorize?client_id=${clientId()}&permissions=${perms}&scope=bot%20applications.commands` +
    (guildId ? `&guild_id=${guildId}&disable_guild_select=true` : "")
  );
}

export function avatarUrl(user) {
  if (user.avatar) return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=256`;
  return `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(user.id) >> 22n) % 6n)}.png`;
}

function parseEmoji(str) {
  if (!str) return undefined;
  const m = str.match(/^<(a?):(\w+):(\d+)>$/);
  return m ? { id: m[3], name: m[2], animated: !!m[1] } : { name: str };
}

const BUTTON_STYLE = { Primary: 1, Secondary: 2, Success: 3, Danger: 4 };

// Kirim pesan ke channel; gambar dikirim sebagai lampiran (multipart).
async function sendMessage(channelId, payload, files = []) {
  if (!files.length) return call("POST", `/channels/${channelId}/messages`, { json: payload });
  const form = new FormData();
  form.append("payload_json", JSON.stringify(payload));
  files.forEach((f, i) => form.append(`files[${i}]`, new Blob([f.data], { type: f.mime }), f.name));
  return call("POST", `/channels/${channelId}/messages`, { form });
}

/* ---------- Aksi ---------- */

export async function getBotGuildIds() {
  const ids = new Set();
  let after;
  for (let i = 0; i < 10; i++) {
    const page = await call("GET", `/users/@me/guilds?limit=200${after ? `&after=${after}` : ""}`);
    for (const g of page) ids.add(g.id);
    if (page.length < 200) break;
    after = page[page.length - 1].id;
  }
  return ids;
}

export async function getGuildInfo(guildId) {
  const [channels, roles] = await Promise.all([
    call("GET", `/guilds/${guildId}/channels`),
    call("GET", `/guilds/${guildId}/roles`)
  ]);
  return {
    channels: channels
      .filter((c) => c.type === 0 || c.type === 5)
      .sort((a, b) => a.position - b.position)
      .map((c) => ({ id: c.id, name: `#${c.name}` })),
    roles: roles
      .filter((r) => r.id !== guildId && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, name: r.name }))
  };
}

export async function getGuildName(guildId) {
  return (await call("GET", `/guilds/${guildId}`)).name;
}

export async function sendPanel(guildId) {
  const cfg = await C.load(guildId);
  if (!cfg.channels.intro) throw new Error("Channel perkenalan belum dipilih.");
  const [channel, serverName] = await Promise.all([
    call("GET", `/channels/${cfg.channels.intro}`).catch(() => null),
    getGuildName(guildId)
  ]);
  if (!channel || ![0, 5].includes(channel.type) || channel.guild_id !== guildId) {
    throw new Error("Channel perkenalan tidak ditemukan atau bukan channel teks.");
  }
  const { embed, files } = await buildEmbed("panel", cfg, { user: "", name: "", server: serverName }, guildId);
  return postPanel(cfg, embed, files);
}

function postPanel(cfg, embed, files) {
  const button = {
    type: 2,
    style: BUTTON_STYLE[cfg.panel.buttonStyle] ?? 1,
    label: cfg.panel.buttonLabel,
    custom_id: "start_introduction"
  };
  const emoji = parseEmoji(cfg.panel.buttonEmoji);
  if (emoji) button.emoji = emoji;
  return sendMessage(
    cfg.channels.intro,
    { embeds: [embed], components: [{ type: 1, components: [button] }], allowed_mentions: { parse: [] } },
    files
  );
}

export async function postIntroduction(channelId, embed, files, userId) {
  return sendMessage(channelId, { embeds: [embed], allowed_mentions: { parse: [], users: [userId] } }, files);
}

export function addRole(guildId, userId, roleId) {
  return call("PUT", `/guilds/${guildId}/members/${userId}/roles/${roleId}`, { reason: "Kenalan Bot: perkenalan selesai" });
}

// Setup sekali klik: buat role Member & channel #perkenalan (memakai yang sudah ada bila namanya sama).
export async function autoSetup(guildId) {
  const [roles, channels] = await Promise.all([
    call("GET", `/guilds/${guildId}/roles`),
    call("GET", `/guilds/${guildId}/channels`)
  ]);
  const cfg = await C.load(guildId);
  const log = [];

  let memberId = cfg.roles.member && roles.some((r) => r.id === cfg.roles.member) ? cfg.roles.member : null;
  if (!memberId) {
    const found = roles.find((r) => r.name.toLowerCase() === "member" && !r.managed);
    if (found) {
      memberId = found.id;
      log.push("Memakai role yang sudah ada: Member");
    } else {
      const created = await call("POST", `/guilds/${guildId}/roles`, {
        json: { name: "Member", color: 0xd8b4fe },
        reason: "Kenalan Bot: setup otomatis"
      });
      memberId = created.id;
      log.push("Membuat role: Member");
    }
  }
  cfg.roles.member = memberId;

  let introId = cfg.channels.intro && channels.some((c) => c.id === cfg.channels.intro) ? cfg.channels.intro : null;
  if (!introId) {
    const found = channels.find((c) => c.type === 0 && c.name === "perkenalan");
    if (found) {
      introId = found.id;
      log.push("Memakai channel yang sudah ada: #perkenalan");
    } else {
      // Semua orang bisa melihat & membaca, hanya bot yang bisa mengirim.
      const created = await call("POST", `/guilds/${guildId}/channels`, {
        json: {
          name: "perkenalan",
          type: 0,
          permission_overwrites: [
            { id: guildId, type: 0, allow: String(P.VIEW | P.HISTORY), deny: String(P.SEND) },
            { id: clientId(), type: 1, allow: String(P.VIEW | P.SEND | P.EMBED | P.ATTACH) }
          ]
        },
        reason: "Kenalan Bot: setup otomatis"
      });
      introId = created.id;
      log.push("Membuat channel: #perkenalan");
    }
  }
  cfg.channels.intro = introId;

  await C.save(guildId, cfg);
  return log;
}

// Izin efektif bot di sebuah channel (aturan izin Discord: base -> @everyone -> role -> member).
function channelPerms(channel, guildId, memberRoleIds, base) {
  if (base & P.ADMIN) return ALL_PERMS;
  let p = base;
  const ow = channel.permission_overwrites || [];
  const ev = ow.find((o) => o.type === 0 && o.id === guildId);
  if (ev) p = (p & ~BigInt(ev.deny)) | BigInt(ev.allow);
  let allow = 0n, deny = 0n;
  for (const o of ow) {
    if (o.type === 0 && memberRoleIds.includes(o.id)) {
      allow |= BigInt(o.allow);
      deny |= BigInt(o.deny);
    }
  }
  p = (p & ~deny) | allow;
  const mo = ow.find((o) => o.type === 1 && o.id === clientId());
  if (mo) p = (p & ~BigInt(mo.deny)) | BigInt(mo.allow);
  return p;
}

// Pemeriksaan konfigurasi: daftar masalah umum beserta solusinya.
export async function checkSetup(guildId) {
  const cfg = await C.load(guildId);
  const [roles, me] = await Promise.all([
    call("GET", `/guilds/${guildId}/roles`),
    call("GET", `/guilds/${guildId}/members/${clientId()}`)
  ]);
  const out = [];
  const add = (ok, text) => out.push({ ok, text });

  const everyone = roles.find((r) => r.id === guildId);
  const myRoles = roles.filter((r) => me.roles.includes(r.id));
  let base = BigInt(everyone?.permissions || "0");
  for (const r of myRoles) base |= BigInt(r.permissions);
  const isAdmin = (base & P.ADMIN) !== 0n;
  add(isAdmin || (base & P.MANAGE_ROLES) !== 0n, "Bot punya izin Manage Roles");

  const memberRole = cfg.roles.member && roles.find((r) => r.id === cfg.roles.member);
  if (!memberRole) {
    add(false, "Role “Member” belum dipilih");
  } else {
    const top = Math.max(0, ...myRoles.map((r) => r.position));
    add(top > memberRole.position, `Role bot berada di atas role “${memberRole.name}” (geser role bot ke atas di Server Settings → Roles)`);
  }

  const ch = cfg.channels.intro && (await call("GET", `/channels/${cfg.channels.intro}`).catch(() => null));
  if (!ch) {
    add(false, "Channel perkenalan belum dipilih");
  } else {
    const p = channelPerms(ch, guildId, me.roles, base);
    const need = P.VIEW | P.SEND | P.EMBED | P.ATTACH;
    add((p & need) === need, `Bot bisa kirim pesan, embed, dan gambar di #${ch.name}`);
  }
  return out;
}

// Daftarkan /panel sekali saja (otomatis saat admin pertama kali login ke dashboard).
export async function ensureCommands() {
  const flag = `commands-v1-${clientId()}`;
  if (await store.getFlag(flag)) return false;
  await call("PUT", `/applications/${clientId()}/commands`, {
    json: [
      {
        name: "panel",
        type: 1,
        description: "Mengirim panel perkenalan member",
        default_member_permissions: "8",
        contexts: [0],
        integration_types: [0]
      }
    ]
  });
  await store.setFlag(flag);
  return true;
}
