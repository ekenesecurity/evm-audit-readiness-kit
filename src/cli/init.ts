import { copyFile, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CACHE_FILENAME,
  isStandaloneMovableFile,
  resolveTrackedFiles,
  writeCache,
} from "../core/cache.js";
import { fileExists } from "../core/runner.js";
import type { TrackedDocKey } from "../core/types.js";
import { READINESS_TEMPLATES } from "../templates/index.js";

export interface MovedTemplateEntry {
  key: TrackedDocKey;
  from: string;
  to: string;
}

export interface InitOptions {
  /** Only scaffold/process the specified keys (used by Phase 4 post-check offer). */
  onlyKeys?: TrackedDocKey[];
  /**
   * When true (default for `init`), moves existing standalone readiness files
   * (such as root `SCOPE.md` or `scope.md`) into `audit-readiness/` while
   * preserving their contents and updating `.prefreeze-cache.json`.
   */
  moveExistingToAuditReadiness?: boolean;
}

export interface InitResult {
  created: string[];
  moved: MovedTemplateEntry[];
  skipped: string[];
  cachePath: string;
}

async function moveFileSafely(srcAbs: string, destAbs: string): Promise<void> {
  await mkdir(path.dirname(destAbs), { recursive: true });
  try {
    await rename(srcAbs, destAbs);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EXDEV") {
      await copyFile(srcAbs, destAbs);
      await unlink(srcAbs);
    } else {
      throw err;
    }
  }
}

export async function runInit(rootDir: string, options: InitOptions = {}): Promise<InitResult> {
  const created: string[] = [];
  const moved: MovedTemplateEntry[] = [];
  const skipped: string[] = [];

  const moveExisting = options.moveExistingToAuditReadiness ?? true;
  const keyFilter = options.onlyKeys ? new Set<TrackedDocKey>(options.onlyKeys) : null;

  // Resolve current locations (honoring & self-healing any existing cache)
  const resolution = await resolveTrackedFiles(rootDir, { updateCache: false });
  const updatedFiles: Record<TrackedDocKey, string | null> = { ...resolution.files };

  for (const tpl of READINESS_TEMPLATES) {
    if (keyFilter && !keyFilter.has(tpl.key)) continue;

    const destAbs = path.join(rootDir, tpl.relPath);
    const destAlreadyExists = await fileExists(destAbs);

    if (destAlreadyExists) {
      skipped.push(tpl.relPath);
      updatedFiles[tpl.key] = tpl.relPath;
      continue;
    }

    const existingRel = updatedFiles[tpl.key];
    if (existingRel && existingRel !== tpl.relPath) {
      const existingAbs = path.join(rootDir, existingRel);
      if (await fileExists(existingAbs)) {
        if (moveExisting && tpl.moveable && isStandaloneMovableFile(tpl.key, existingRel)) {
          await moveFileSafely(existingAbs, destAbs);
          moved.push({ key: tpl.key, from: existingRel, to: tpl.relPath });
          // Immediately update the cache entry to the new location in audit-readiness/
          updatedFiles[tpl.key] = tpl.relPath;
          continue;
        }
        // Existing file/section stays where it is; do not create a duplicate template
        skipped.push(existingRel);
        updatedFiles[tpl.key] = existingRel;
        continue;
      }
    }

    // Truly missing everywhere -> create starter template in audit-readiness/ (or root for .env.example)
    await mkdir(path.dirname(destAbs), { recursive: true });
    await writeFile(destAbs, tpl.content, "utf8");
    created.push(tpl.relPath);
    updatedFiles[tpl.key] = tpl.relPath;
  }

  await writeCache(rootDir, updatedFiles);

  return {
    created,
    moved,
    skipped,
    cachePath: CACHE_FILENAME,
  };
}
