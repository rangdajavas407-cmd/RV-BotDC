// Dashboard web multi-server dengan login Discord (OAuth2), berjalan sebagai Netlify Function.
// Halaman HTML-nya sendiri statis (public/index.html); function ini hanya melayani /api/* dan /auth/*.
import crypto from "node:crypto";
import * as C from "../lib/config.mjs";
import * as store from "../lib/store.mjs";
import * as bot from "../lib/discord.mjs";

const DISCORD_API = "https://discord.com/api/v10";
const SESSION_TTL = 7 * 24 * 3600 * 1000;
const GUILD_ID_RE = /^\d{5,25}$/;

function parseCookies(header = "") {
  const out = {};
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) {
      try {
        out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
      } catch {}
    }
  }
  return out;
}

// Hak mengelola server: pemilik, Administrator, atau Manage Server.
function canManage(g) {
  if (g.owner) return true;
  const p = BigInt(g.permissions || "0");
  return (p & bot.P.ADMIN) !== 0n || (p & bot.P.MANAGE_GUILD) !== 0n;
}

async function readBody(req, limit) {
  const len = parseInt(req.headers.get("content-length") || "0", 10);
  if (len > limit) throw Object.assign(new Error("Request terlalu besar"), { status: 413 });
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length > limit) throw Object.assign(new Error("Request terlalu besar"), { status: 413 });
  return buf;
}

async function handle(req) {
  const url = new URL(req.url);
  const p = url.pathname;
  const BASE_URL = (process.env.BASE_URL || url.origin).replace(/\/$/, "");
  const secure = BASE_URL.startsWith("https://");
  const redirectUri = `${BASE_URL}/auth/callback`;
  const cookies = parseCookies(req.headers.get("cookie") || "");
  const { CLIENT_ID, CLIENT_SECRET } = process.env;

  const send = (status, data, cookiesToSet = []) => {
    const h = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    for (const c of cookiesToSet) h.append("Set-Cookie", c);
    return new Response(JSON.stringify(data), { status, headers: h });
  };
  const redirect = (location, cookiesToSet = []) => {
    const h = new Headers({ Location: location, "Cache-Control": "no-store" });
    for (const c of cookiesToSet) h.append("Set-Cookie", c);
    return new Response(null, { status: 302, headers: h });
  };
  const cookie = (name, value, maxAgeSec) =>
    `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;

  if (p === "/healthz") return send(200, { ok: true });

  if (!CLIENT_ID || !CLIENT_SECRET || !process.env.TOKEN) {
    return send(500, { error: "Environment variable TOKEN / CLIENT_ID / CLIENT_SECRET belum diisi di Netlify." });
  }

  /* ---- Login Discord ---- */
  if (req.method === "GET" && p === "/auth/login") {
    const state = crypto.randomBytes(16).toString("hex");
    const authUrl =
      "https://discord.com/oauth2/authorize?" +
      new URLSearchParams({ client_id: CLIENT_ID, response_type: "code", redirect_uri: redirectUri, scope: "identify guilds", state, prompt: "none" });
    return redirect(authUrl, [cookie("oauth_state", state, 600)]);
  }

  if (req.method === "GET" && p === "/auth/callback") {
    const state = url.searchParams.get("state");
    const code = url.searchParams.get("code");
    if (!code || !state || state !== cookies.oauth_state) return redirect("/?error=login");
    try {
      const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: "authorization_code", code, redirect_uri: redirectUri })
      });
      if (!tokenRes.ok) throw new Error("token " + tokenRes.status);
      const { access_token } = await tokenRes.json();
      const auth = { Authorization: `Bearer ${access_token}` };
      const [user, guilds] = await Promise.all([
        fetch(`${DISCORD_API}/users/@me`, { headers: auth }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("user")))),
        fetch(`${DISCORD_API}/users/@me/guilds`, { headers: auth }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("guilds"))))
      ]);
      const sid = await store.createSession(
        {
          user: { id: user.id, name: user.global_name || user.username, avatar: user.avatar },
          guilds: guilds.filter(canManage).map((g) => ({ id: g.id, name: g.name, icon: g.icon }))
        },
        SESSION_TTL
      );
      // Daftarkan /panel sekali saja; kegagalan di sini tidak menggagalkan login.
      await bot.ensureCommands().catch((e) => console.error("[dashboard] gagal daftar command:", e.message));
      return redirect("/", [cookie("sid", sid, SESSION_TTL / 1000), cookie("oauth_state", "", 0)]);
    } catch (e) {
      console.error("[dashboard] login gagal:", e.message);
      return redirect("/?error=login");
    }
  }

  if (p === "/auth/logout" && req.method === "POST") {
    await store.deleteSession(cookies.sid);
    return send(200, { ok: true }, [cookie("sid", "", 0)]);
  }

  /* ---- API (harus login) ---- */
  if (!p.startsWith("/api/")) return send(404, { error: "Tidak ditemukan" });

  if (req.method !== "GET") {
    // Tolak request lintas-situs: wajib header khusus + origin sama.
    const origin = req.headers.get("origin");
    if (req.headers.get("x-requested-with") !== "kb" || (origin && new URL(origin).host !== new URL(BASE_URL).host)) {
      return send(403, { error: "Request tidak diizinkan" });
    }
  }

  const session = await store.getSession(cookies.sid);
  if (p === "/api/me" && !session) return send(401, { error: "Belum login", inviteUrl: bot.inviteUrl() });
  if (!session) return send(401, { error: "Sesi habis, silakan login ulang" });

  if (req.method === "GET" && p === "/api/me") {
    const inGuilds = await bot.getBotGuildIds().catch(() => new Set());
    const guilds = session.guilds.map((g) => ({ ...g, botIn: inGuilds.has(g.id), inviteUrl: bot.inviteUrl(g.id) }));
    guilds.sort((a, b) => Number(b.botIn) - Number(a.botIn) || a.name.localeCompare(b.name));
    return send(200, { user: session.user, guilds });
  }

  /* ---- API per server: /api/g/:id/... ---- */
  const m = p.match(/^\/api\/g\/(\d+)\/(config|guild|upload|img\/[^/]+|send-panel|check|setup)$/);
  if (!m || !GUILD_ID_RE.test(m[1])) return send(404, { error: "Tidak ditemukan" });
  const gid = m[1];
  const route = m[2];

  if (!session.guilds.some((g) => g.id === gid)) return send(403, { error: "Kamu bukan pengelola server ini" });

  const guard = async (fn) => {
    try {
      return send(200, await fn());
    } catch (e) {
      return send(400, { error: e.message });
    }
  };

  if (route === "config" && req.method === "GET") return send(200, await C.load(gid));
  if (route === "config" && req.method === "PUT") {
    const body = JSON.parse((await readBody(req, 1024 * 1024)).toString() || "{}");
    return send(200, await C.save(gid, body));
  }
  if (route === "guild" && req.method === "GET") return guard(() => bot.getGuildInfo(gid));
  if (route === "check" && req.method === "GET") return guard(() => bot.checkSetup(gid));
  if (route === "setup" && req.method === "POST") return guard(async () => ({ log: await bot.autoSetup(gid), config: await C.load(gid) }));
  if (route === "send-panel" && req.method === "POST") return guard(async () => (await bot.sendPanel(gid), { ok: true }));

  if (route === "upload" && req.method === "POST") {
    const buf = await readBody(req, C.MAX_IMAGE_BYTES + 1024);
    return guard(() => C.saveImage(gid, url.searchParams.get("section"), url.searchParams.get("slot"), buf));
  }
  if (route === "upload" && req.method === "DELETE") {
    return guard(() => C.deleteImage(gid, url.searchParams.get("section"), url.searchParams.get("slot")));
  }

  if (route.startsWith("img/") && req.method === "GET") {
    const img = await C.getImage(gid, decodeURIComponent(route.slice(4)));
    if (!img) return send(404, { error: "Tidak ditemukan" });
    return new Response(img.data, {
      status: 200,
      headers: { "Content-Type": img.mime, "Cache-Control": "private, max-age=60", "X-Content-Type-Options": "nosniff" }
    });
  }

  return send(404, { error: "Tidak ditemukan" });
}

export default async (req) => {
  try {
    return await handle(req);
  } catch (e) {
    console.error("[dashboard] error:", e);
    const status = e.status || 500;
    return new Response(JSON.stringify({ error: status === 413 ? "File terlalu besar" : "Terjadi kesalahan di server" }), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }
};

export const config = { path: ["/api/*", "/auth/*", "/healthz"] };
