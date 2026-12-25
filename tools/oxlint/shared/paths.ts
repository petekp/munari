import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

// npm run lint runs oxlint from the repo root. Both paths are resolved, because
// macOS reports a temporary file under /var and the working directory under /private/var.
export function repoRelativePath(filename: string): string {
  if (!path.isAbsolute(filename)) return filename.replaceAll("\\", "/");
  const real = existsSync(filename) ? realpathSync(filename) : filename;
  return path.relative(realpathSync(process.cwd()), real).replaceAll("\\", "/");
}
