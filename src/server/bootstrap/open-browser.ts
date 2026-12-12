import { spawn } from "node:child_process";

/** Open a URL in the user's default browser without waiting for it to exit. */
export function openInBrowser(url: string): void {
  const [command, args] = browserCommand(url);
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {
    console.error(`Could not open a browser. Open ${url} yourself.`);
  });
  child.unref();
}

function browserCommand(url: string): [string, string[]] {
  // Direct process spawn, not `cmd /c start`: a user-supplied --base-url must
  // never be interpreted as a shell command (&, |, ^, quotes).
  if (process.platform === "win32") return ["rundll32.exe", ["url.dll,FileProtocolHandler", url]];
  if (process.platform === "darwin") return ["open", [url]];
  return ["xdg-open", [url]];
}
