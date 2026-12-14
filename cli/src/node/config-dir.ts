import { isAbsolute, join } from "node:path";

/**
 * The folder of the CLI's own files: the credentials file of `login --insecure-storage` and the
 * refresh locks. `$XDG_CONFIG_HOME/slotmirror` (default `~/.config/slotmirror`), on Windows
 * `%APPDATA%\slotmirror`.
 */
export function configDir(
  env: Readonly<Record<string, string | undefined>>,
  platform: string,
  home: string,
): string {
  if (platform === "win32") {
    const appData = env["APPDATA"];
    return join(
      appData && isAbsolute(appData) ? appData : join(home, "AppData", "Roaming"),
      "slotmirror",
    );
  }
  const xdg = env["XDG_CONFIG_HOME"];
  // The XDG spec ignores a relative path.
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, ".config"), "slotmirror");
}
