#!/usr/bin/env node
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const SEED_DIR = path.join(DATA_DIR, "seed");
const MANIFEST_PATH = path.join(ROOT, "scripts", "cloudinary-manifest.json");

const CLD_URL_RE =
  /https?:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/(?:v\d+\/)?(?:ungal-nesavalan\/)?(products|categories|hero|banners|journal)\/([^\s"'\\?#]+)/g;

function getUploadRoot() {
  const configured = process.env.UPLOAD_DIR?.trim();
  if (configured) {
    return path.isAbsolute(configured) ? configured : path.resolve(ROOT, configured);
  }
  return path.join(ROOT, "uploads");
}

function toTargetUrl(folder, filename) {
  return `/api/uploads/${folder}/${filename}`;
}

function rewriteString(input) {
  let count = 0;
  const output = input.replace(CLD_URL_RE, (_match, folder, filename) => {
    count += 1;
    return toTargetUrl(folder, filename);
  });
  return { output, count };
}

function collectCloudinaryEntries(text, map) {
  for (const m of text.matchAll(CLD_URL_RE)) {
    const cloudinaryUrl = m[0];
    const folder = m[1];
    const filename = m[2];
    const targetUrl = toTargetUrl(folder, filename);
    if (!map.has(cloudinaryUrl)) {
      map.set(cloudinaryUrl, { cloudinaryUrl, targetUrl, folder, filename });
    }
  }
}

function resolveDbUrl(allowCommentedEnv) {
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  if (!allowCommentedEnv) return null;
  const envLocal = path.join(ROOT, ".env.local");
  if (!fs.existsSync(envLocal)) return null;
  const text = fs.readFileSync(envLocal, "utf8");
  const m = text.match(/^#?\s*DATABASE_URL\s*=\s*"([^"]+)"/m) || text.match(/^#?\s*DATABASE_URL\s*=\s*(\S+)/m);
  return m ? m[1] : null;
}

async function listJsonFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.endsWith(".json"))
    .map((e) => path.join(dir, e.name));
}

async function loadManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) return new Map();
  const raw = await fsp.readFile(MANIFEST_PATH, "utf8");
  const arr = JSON.parse(raw);
  const map = new Map();
  for (const item of arr) {
    map.set(item.cloudinaryUrl, item);
  }
  return map;
}

async function saveManifest(map) {
  const sorted = [...map.values()].sort((a, b) => a.targetUrl.localeCompare(b.targetUrl));
  await fsp.writeFile(MANIFEST_PATH, JSON.stringify(sorted, null, 2) + "\n", "utf8");
  return sorted.length;
}

async function walkFiles(dir, out = []) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      await walkFiles(full, out);
    } else if (e.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function parseArgs(argv) {
  const args = new Set(argv);
  const sourceIdx = argv.indexOf("--source");
  const sourceDir = sourceIdx >= 0 ? argv[sourceIdx + 1] : null;
  const backupIdx = argv.indexOf("--backup");
  const backupDir = backupIdx >= 0 ? path.resolve(ROOT, argv[backupIdx + 1]) : null;
  return {
    dryRun: args.has("--dry-run"),
    rewrite: args.has("--rewrite"),
    download: args.has("--download"),
    status: args.has("--status"),
    syncDb: args.has("--sync-db"),
    sourceDir,
    backupDir
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const uploadRoot = getUploadRoot();
  const manifest = await loadManifest();

  const jsonFiles = [
    ...(await listJsonFiles(DATA_DIR)),
    ...(await listJsonFiles(SEED_DIR))
  ];

  // 1. Scan JSON files for any remaining Cloudinary URLs
  let jsonReplacements = 0;
  for (const file of jsonFiles) {
    const raw = await fsp.readFile(file, "utf8");
    collectCloudinaryEntries(raw, manifest);
    if (opts.rewrite) {
      const { output, count } = rewriteString(raw);
      if (count > 0) {
        JSON.parse(output);
        jsonReplacements += count;
        if (!opts.dryRun) {
          await fsp.writeFile(file, output, "utf8");
        }
        console.log(`${opts.dryRun ? "[dry-run] " : ""}Rewrote ${count} URL(s) in ${path.relative(ROOT, file)}`);
      }
    }
  }

  // 2. Scan / rewrite Hostinger MySQL collections if requested or DATABASE_URL is active
  const dbUrl = resolveDbUrl(opts.syncDb);
  let dbReplacements = 0;
  if (dbUrl && (opts.rewrite || opts.syncDb)) {
    const conn = await mysql.createConnection(dbUrl);
    try {
      const [rows] = await conn.execute("SELECT name, `rows` FROM collections");
      for (const row of rows) {
        const rawText = typeof row.rows === "string" ? row.rows : JSON.stringify(row.rows);
        collectCloudinaryEntries(rawText, manifest);
        if (opts.rewrite) {
          const { output, count } = rewriteString(rawText);
          if (count > 0) {
            JSON.parse(output);
            dbReplacements += count;
            if (!opts.dryRun) {
              await conn.execute(
                "UPDATE collections SET `rows` = ?, updated_at = NOW() WHERE name = ?",
                [output, row.name]
              );
            }
            console.log(`${opts.dryRun ? "[dry-run] " : ""}MySQL "${row.name}": rewrote ${count} URL(s)`);
          }
        }
      }
    } finally {
      await conn.end();
    }
  } else if (opts.syncDb && !dbUrl) {
    console.warn("Warning: --sync-db requested but no DATABASE_URL found.");
  }

  if (!opts.dryRun && manifest.size > 0) {
    const total = await saveManifest(manifest);
    console.log(`Manifest saved: ${total} unique image(s) -> ${path.relative(ROOT, MANIFEST_PATH)}`);
  }

  // 3. Copy files from --source <dir> (e.g. extracted Cloudinary export or local backup)
  if (opts.sourceDir) {
    const srcRoot = path.resolve(opts.sourceDir);
    if (!fs.existsSync(srcRoot)) {
      console.error(`Source directory not found: ${srcRoot}`);
      process.exit(1);
    }
    const sourceFiles = await walkFiles(srcRoot);
    const byRel = new Map();
    const byName = new Map();
    for (const full of sourceFiles) {
      const rel = path.relative(srcRoot, full).replace(/\\/g, "/");
      byRel.set(rel, full);
      byName.set(path.basename(full), full);
    }

    let copied = 0;
    let alreadyPresent = 0;
    let missingInSource = 0;

    for (const entry of manifest.values()) {
      const dest = path.join(uploadRoot, entry.folder, entry.filename);
      if (fs.existsSync(dest)) {
        alreadyPresent += 1;
        continue;
      }
      const match =
        byRel.get(`ungal-nesavalan/${entry.folder}/${entry.filename}`) ||
        byRel.get(`${entry.folder}/${entry.filename}`) ||
        byName.get(entry.filename);
      if (!match) {
        missingInSource += 1;
        continue;
      }
      if (!opts.dryRun) {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.copyFile(match, dest);
        if (opts.backupDir) {
          const backupDest = path.join(opts.backupDir, entry.folder, entry.filename);
          await fsp.mkdir(path.dirname(backupDest), { recursive: true });
          await fsp.copyFile(match, backupDest);
        }
      }
      copied += 1;
    }
    console.log(`Source import: copied=${copied}, alreadyPresent=${alreadyPresent}, notFoundInSource=${missingInSource}`);
  }

  // 4. Download missing files directly from Cloudinary URLs (when account is active)
  if (opts.download) {
    let downloaded = 0;
    let skipped = 0;
    let failed = 0;

    const entries = [...manifest.values()];
    const concurrency = 8;
    let idx = 0;

    async function worker() {
      while (idx < entries.length) {
        const entry = entries[idx++];
        const dest = path.join(uploadRoot, entry.folder, entry.filename);
        if (fs.existsSync(dest)) {
          skipped += 1;
          continue;
        }
        try {
          const res = await fetch(entry.cloudinaryUrl);
          if (!res.ok) {
            failed += 1;
            if (failed <= 3) {
              console.error(`Download failed (${res.status}) for ${entry.cloudinaryUrl}`);
            }
            continue;
          }
          const buf = Buffer.from(await res.arrayBuffer());
          if (!opts.dryRun) {
            await fsp.mkdir(path.dirname(dest), { recursive: true });
            await fsp.writeFile(dest, buf);
            if (opts.backupDir) {
              const backupDest = path.join(opts.backupDir, entry.folder, entry.filename);
              await fsp.mkdir(path.dirname(backupDest), { recursive: true });
              await fsp.writeFile(backupDest, buf);
            }
          }
          downloaded += 1;
        } catch (err) {
          failed += 1;
          if (failed <= 3) {
            console.error(`Download error for ${entry.cloudinaryUrl}: ${err.message}`);
          }
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    console.log(`Download summary: downloaded=${downloaded}, skipped=${skipped}, failed=${failed}`);
  }

  // 5. Status check
  if (opts.status || (!opts.rewrite && !opts.download && !opts.sourceDir)) {
    let present = 0;
    let missing = 0;
    const missingSamples = [];
    for (const entry of manifest.values()) {
      const dest = path.join(uploadRoot, entry.folder, entry.filename);
      if (fs.existsSync(dest)) {
        present += 1;
      } else {
        missing += 1;
        if (missingSamples.length < 10) missingSamples.push(`${entry.folder}/${entry.filename}`);
      }
    }
    console.log(`Upload status (${uploadRoot}): present=${present}, missing=${missing}, total=${manifest.size}`);
    if (missingSamples.length > 0) {
      console.log("Sample missing files:", missingSamples);
    }
  }

  if (opts.rewrite) {
    console.log(`Rewrite totals: json=${jsonReplacements}, mysql=${dbReplacements}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
