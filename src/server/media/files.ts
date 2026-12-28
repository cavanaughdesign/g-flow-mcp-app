import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync, statSync } from "node:fs";
import { copyFile, constants, link, rm, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";

export function isSafeName(name: string): boolean {
  return !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) && !!name.trim();
}

export function projectDir(root: string, project: string) {
  if (!isSafeName(project)) throw new Error("Invalid project name.");
  mkdirSync(root, { recursive: true });
  const base = realpathSync(root);
  const dir = join(base, project);
  mkdirSync(dir, { recursive: true });
  if (dirname(realpathSync(dir)) !== base) throw new Error("Project directory escapes output root.");
  return dir;
}

function requireLocal(path: string) {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path) || path.replace(/^[a-z]:/i, "").includes(":"))
    throw new Error("Expected an absolute local media path.");
}

export function localInput(path: string) {
  requireLocal(path);
  const file = realpathSync(path);
  requireLocal(file);
  if (!statSync(file).isFile()) throw new Error("Expected a regular media file.");
  return file;
}

// Publish only finished files and never replace an existing render or source.
export async function publishMedia(target: string, write: (temporary: string) => Promise<unknown>) {
  requireLocal(target);
  const dir = dirname(resolve(target));
  const ext = extname(target);
  if (!isSafeName(basename(target)) || !/^\.(mp4|png|jpe?g|webp|m4a|mp3|wav|srt)$/i.test(ext))
    throw new Error("Invalid media output name.");
  mkdirSync(dir, { recursive: true });
  requireLocal(realpathSync(dir));
  const temporary = join(dir, ".g-flow-" + randomUUID() + ext);
  try {
    await write(temporary);
    if (!(await stat(temporary)).size) throw new Error("Empty media output.");
    for (let i = 0; i < 3; i++) {
      const dest = i ? join(dir, basename(target, ext) + "-" + randomUUID() + ext) : target;
      try {
        await link(temporary, dest).catch(async (err: NodeJS.ErrnoException) => {
          if (!["ENOTSUP", "EPERM", "EOPNOTSUPP"].includes(err.code ?? "")) throw err;
          await copyFile(temporary, dest, constants.COPYFILE_EXCL);
        });
        return dest;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
    }
    throw new Error("Unable to reserve an output filename.");
  } finally {
    await rm(temporary, { force: true });
  }
}

let rendering = 0;
export async function withRenderer<T>(render: () => Promise<T>): Promise<T> {
  if (rendering >= 2) throw new Error("Local renderers busy. Retry after a render finishes.");
  rendering++;
  try { return await render(); } finally { rendering--; }
}
