// Terminal Ctrl/Cmd-click handler for Rocinante:
// 1. Remote localhost / 127.0.0.1 / 0.0.0.0 URLs rewrite to the terminal's
//    Tailscale machine name so dev servers on fleet boxes open directly.
// 2. Local directory paths open in the file manager over D-Bus (FileManager1),
//    falling back to xdg-open (or Finder on macOS). Regular files and
//    file:line links pass through to Herdr's native opener.

import { exec, window } from "herdr";

const LOCALHOST = /^(https?:\/\/)(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?=(?::\d+)?(?:\/|$))/i;
const fileUri = (p) => "file://" + p.split("/").map(encodeURIComponent).join("/");

async function openUrl(url) {
  const cmd = window()?.platform === "macos" ? "open" : "xdg-open";
  await exec(cmd, [url]);
}

async function openFolder(path) {
  const target = path.replace(/\/+$/, "") || "/";
  if (window()?.platform === "macos") {
    await exec("open", [target]);
    return;
  }
  try {
    const r = await exec("gdbus", [
      "call", "--session",
      "--dest", "org.freedesktop.FileManager1",
      "--object-path", "/org/freedesktop/FileManager1",
      "--method", "org.freedesktop.FileManager1.ShowFolders",
      `['${fileUri(target).replace(/'/g, "%27")}']`,
      "",
    ]);
    if (r.code === 0) return;
  } catch {}
  await exec("xdg-open", [target]);
}

export async function handleLink(click) {
  const { link, source } = click ?? {};
  if (!link || !source) return "pass";

  if (link.kind === "url") {
    if (!source.machine || !LOCALHOST.test(link.url)) return "pass";
    const rewritten = link.url.replace(LOCALHOST, `$1${source.machine}`);
    await openUrl(rewritten);
    return "handled";
  }

  if (link.kind === "file") {
    if (source.machine || !link.path || link.line) return "pass";
    const check = await exec("sh", ["-c", '[ -d "$1" ]', "x", link.path]);
    if (check.code !== 0) return "pass";
    await openFolder(link.path);
    return "handled";
  }

  return "pass";
}
