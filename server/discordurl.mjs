// Discord attachment URLs (cdn / media proxy). Signed links expire; download them.
const DISCORD_MEDIA_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const ATTACHMENT_PATH = /\/(?:ephemeral-)?attachments\//i;

export function normalizePastedUrl(raw) {
  let value = String(raw || "").trim();
  if (value.startsWith("<") && value.endsWith(">")) {
    value = value.slice(1, -1).trim();
  }
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value.replace(/[),.\]]+$/, "");
}

export function isDiscordMediaUrl(raw) {
  const trimmed = normalizePastedUrl(raw);
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  return DISCORD_MEDIA_HOSTS.has(host) && ATTACHMENT_PATH.test(url.pathname);
}

export function filenameFromDiscordUrl(raw) {
  try {
    const url = new URL(normalizePastedUrl(raw));
    const last = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "");
    return last || "discord-media";
  } catch {
    return "discord-media";
  }
}
