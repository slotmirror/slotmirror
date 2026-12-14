/**
 * The program that opens a URL in the default browser, per platform, started without a shell so
 * that no character of the URL is read as shell syntax.
 */
export function browserCommand(
  platform: string,
  url: string,
): { command: string; args: string[] } | undefined {
  switch (platform) {
    case "darwin":
      return { command: "open", args: [url] };
    case "win32":
      // `start` is a builtin of cmd.exe and would need a shell; url.dll opens the URL directly.
      return { command: "rundll32", args: ["url.dll,FileProtocolHandler", url] };
    case "linux":
    case "freebsd":
    case "openbsd":
      return { command: "xdg-open", args: [url] };
    default:
      return undefined;
  }
}
