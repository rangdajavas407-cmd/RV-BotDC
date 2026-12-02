// Membangun embed Discord (JSON mentah untuk REST API) dari konfigurasi dashboard.
import { getImage } from "./config.mjs";

export function fill(text, ctx) {
  return String(text || "")
    .replaceAll("{user}", ctx.user ?? "")
    .replaceAll("{name}", ctx.name ?? "")
    .replaceAll("{server}", ctx.server ?? "")
    .replaceAll("{fields}", ctx.fieldsList ?? "");
}

// Daftar pertanyaan untuk placeholder {fields} di panel.
function fieldsList(cfg) {
  const prefix = cfg.result.fieldPrefix || "✦";
  return cfg.form.fields.map((f) => `${prefix} ${f.label}`).join("\n");
}

// section: "panel" | "result"
// ctx: { user, name, server, avatarUrl, answers? }
// Hasil: { embed, files: [{ name, mime, data }] }
export async function buildEmbed(section, cfg, ctx, guildId) {
  const s = cfg[section];
  const c = { ...ctx, fieldsList: fieldsList(cfg) };
  const embed = { color: parseInt(s.color.slice(1), 16) };
  const files = [];

  const title = fill(s.title, c);
  const desc = fill(s.description, c);
  const footer = fill(s.footer, c);
  if (title) embed.title = title.slice(0, 256);
  if (desc) embed.description = desc.slice(0, 4096);
  if (footer) embed.footer = { text: footer.slice(0, 2048) };

  if (s.thumbnail === "avatar" && ctx.avatarUrl) {
    embed.thumbnail = { url: ctx.avatarUrl };
  } else if (s.thumbnail === "custom" && s.thumbnailFile) {
    const img = await getImage(guildId, s.thumbnailFile);
    if (img) {
      files.push({ name: s.thumbnailFile, mime: img.mime, data: img.data });
      embed.thumbnail = { url: `attachment://${s.thumbnailFile}` };
    }
  }

  const banner = s.image ? await getImage(guildId, s.image) : null;
  if (banner) {
    files.push({ name: s.image, mime: banner.mime, data: banner.data });
    embed.image = { url: `attachment://${s.image}` };
  }

  if (section === "result") {
    const prefix = s.fieldPrefix ? `${s.fieldPrefix} ` : "";
    embed.fields = cfg.form.fields.map((f, i) => {
      const raw = (ctx.answers?.[i] || "").trim();
      let value = raw || s.emptyText;
      if (raw && f.quote) value = `“${raw}”`;
      return { name: `${prefix}${f.label}`.slice(0, 256), value: value.slice(0, 1024), inline: !!f.inline };
    });
    if (s.timestamp) embed.timestamp = new Date().toISOString();
  }

  return { embed, files };
}
