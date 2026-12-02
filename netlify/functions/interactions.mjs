// Endpoint interaksi Discord: tombol, form (modal), dan perintah /panel.
// Discord memanggil alamat ini langsung, jadi tidak perlu bot yang menyala terus.
import * as C from "../lib/config.mjs";
import * as bot from "../lib/discord.mjs";
import { buildEmbed } from "../lib/embeds.mjs";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

const EPHEMERAL = 64;
const reply = (content) => json({ type: 4, data: { content, flags: EPHEMERAL } });

function displayName(member) {
  return member.nick || member.user.global_name || member.user.username;
}

export default async (req) => {
  if (req.method !== "POST") return new Response("Kenalan Bot interactions endpoint", { status: 200 });

  const raw = await req.text();
  const ok = bot.verifySignature(raw, req.headers.get("x-signature-ed25519"), req.headers.get("x-signature-timestamp"));
  if (!ok) return new Response("invalid request signature", { status: 401 });

  const i = JSON.parse(raw);
  if (i.type === 1) return json({ type: 1 }); // PING

  try {
    if (!i.guild_id || !i.member) return reply("Perintah ini hanya bisa dipakai di dalam server.");
    const gid = i.guild_id;

    // /panel (hanya admin)
    if (i.type === 2 && i.data?.name === "panel") {
      if ((BigInt(i.member.permissions || "0") & bot.P.ADMIN) === 0n) {
        return reply("Hanya admin yang bisa menggunakan perintah ini.");
      }
      try {
        await bot.sendPanel(gid);
      } catch (err) {
        return reply(err.message);
      }
      return reply("Panel perkenalan berhasil dikirim! 🌸");
    }

    // Tombol -> buka form
    if (i.type === 3 && i.data?.custom_id === "start_introduction") {
      const cfg = await C.load(gid);
      if (cfg.roles.member && i.member.roles.includes(cfg.roles.member)) return reply(cfg.result.alreadyMessage);
      return json({
        type: 9,
        data: {
          custom_id: "introduction_form",
          title: cfg.panel.modalTitle,
          components: cfg.form.fields.map((f, idx) => ({
            type: 1,
            components: [
              {
                type: 4,
                custom_id: `f${idx}`,
                label: f.label,
                style: f.style === "paragraph" ? 2 : 1,
                required: f.required,
                max_length: f.maxLength,
                ...(f.placeholder ? { placeholder: f.placeholder } : {})
              }
            ]
          }))
        }
      });
    }

    // Form dikirim -> posting kenalan + beri role Member
    if (i.type === 5 && i.data?.custom_id === "introduction_form") {
      const cfg = await C.load(gid);
      if (cfg.roles.member && i.member.roles.includes(cfg.roles.member)) return reply(cfg.result.alreadyMessage);
      if (!cfg.channels.intro || !cfg.roles.member) return reply("Bot belum selesai diatur. Hubungi admin server.");

      const vals = {};
      for (const row of i.data.components || []) {
        for (const c of row.components || []) vals[c.custom_id] = (c.value || "").trim();
      }
      // Jawaban dibaca berdasarkan urutan field saat ini.
      const answers = cfg.form.fields.map((_, idx) => vals[`f${idx}`] ?? "");
      const missing = cfg.form.fields.find((f, idx) => f.required && !answers[idx]);
      if (missing) return reply(`"${missing.label}" wajib diisi.`);

      const user = i.member.user;
      // Nama server tidak ada di payload interaksi; ambil hanya bila teks memakai {server}.
      const needsServer = [cfg.result.title, cfg.result.description, cfg.result.footer].some((t) => t.includes("{server}"));
      const serverName = needsServer ? bot.getGuildName(gid).catch(() => "") : Promise.resolve("");

      // Role dulu (langkah yang paling sering gagal), supaya retry tidak membuat kenalan dobel.
      try {
        await bot.addRole(gid, user.id, cfg.roles.member);
      } catch (err) {
        console.error("addRole gagal:", err.message);
        return reply("Bot belum bisa membuka akses chat untukmu. Hubungi admin server (role bot harus berada di atas role Member).");
      }
      try {
        const { embed, files } = await buildEmbed(
          "result",
          cfg,
          { user: `<@${user.id}>`, name: displayName(i.member), server: await serverName, avatarUrl: bot.avatarUrl(user), answers },
          gid
        );
        await bot.postIntroduction(cfg.channels.intro, embed, files, user.id);
      } catch (err) {
        console.error("post kenalan gagal:", err.message);
      }
      return reply(cfg.result.successMessage);
    }

    return reply("Interaksi tidak dikenali.");
  } catch (error) {
    console.error("Interaction error:", error);
    return reply("Terjadi kesalahan. Coba lagi atau hubungi admin server.");
  }
};

export const config = { path: "/interactions" };
