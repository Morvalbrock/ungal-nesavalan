import crypto from "node:crypto";
import path from "node:path";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";

// Hostinger / self-hosted Node.js disk storage for uploaded media.
//
// Files live under `UPLOAD_DIR` (defaults to `<cwd>/uploads`) rather than
// `public/` so runtime admin uploads are not ignored by Next.js's build-time
// static file manifest in `next start` and survive rebuilds. Both newly
// uploaded images and migrated catalog images are served via
// `GET /api/uploads/<folder>/<filename>`.

export const ALLOWED_UPLOAD_MIME = new Map<string, string>([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["image/avif", ".avif"]
]);

export const UPLOAD_FOLDERS = new Set<string>([
  "products",
  "hero",
  "categories",
  "banners",
  "journal"
]);

const MIME_BY_EXT = new Map<string, string>([
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
  [".avif", "image/avif"],
  [".gif", "image/gif"],
  [".svg", "image/svg+xml"]
]);

export function getUploadRoot(): string {
  const configured = process.env.UPLOAD_DIR?.trim();
  if (configured) {
    return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
  }
  // On Hostinger Node.js hosting, releases are copied into versioned folders
  // (e.g. /home/<user>/domains/<domain>/...) and switched on every deploy.
  // Store runtime uploads at the domain root so new deployments never orphan them.
  const cwd = process.cwd();
  const hostingerMatch = cwd.match(/^(\/home\/[^/]+\/domains\/[^/]+)(?:\/|$)/);
  if (hostingerMatch) {
    return path.join(hostingerMatch[1], "media-uploads");
  }
  return path.join(cwd, "uploads");
}

function getSearchRoots(): string[] {
  const roots = [getUploadRoot()];
  const cwdUploads = path.join(process.cwd(), "uploads");
  if (!roots.includes(cwdUploads)) roots.push(cwdUploads);
  const publicUploads = path.join(process.cwd(), "public", "uploads");
  if (!roots.includes(publicUploads)) roots.push(publicUploads);
  roots.push(path.join(process.cwd(), "public"));
  return roots;
}

export function sanitizeSegments(segments: string[]): string[] | null {
  if (!Array.isArray(segments) || segments.length === 0 || segments.length > 6) {
    return null;
  }
  const clean: string[] = [];
  for (const raw of segments) {
    const seg = raw.trim();
    if (!seg || seg === "." || seg === ".." || seg.includes("/") || seg.includes("\\") || seg.includes("\0")) {
      return null;
    }
    clean.push(seg);
  }
  return clean;
}

export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT.get(ext) ?? "application/octet-stream";
}

export async function saveUploadedImage(
  bytes: Buffer,
  folder: string,
  ext: string
): Promise<{ url: string; filePath: string }> {
  const safeFolder = UPLOAD_FOLDERS.has(folder) ? folder : "products";
  const dir = path.join(getUploadRoot(), safeFolder);
  await mkdir(dir, { recursive: true });
  const filename = `${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}${ext}`;
  const filePath = path.join(dir, filename);
  await writeFile(filePath, bytes);
  return {
    url: `/api/uploads/${safeFolder}/${filename}`,
    filePath
  };
}

export async function resolveUploadFile(segments: string[]): Promise<{
  filePath: string;
  size: number;
  mtimeMs: number;
  mimeType: string;
} | null> {
  const clean = sanitizeSegments(segments);
  if (!clean) return null;

  for (const root of getSearchRoots()) {
    const resolvedRoot = path.resolve(root);
    const candidate = path.resolve(resolvedRoot, ...clean);
    if (!candidate.startsWith(resolvedRoot + path.sep)) {
      continue;
    }
    try {
      const st = await stat(candidate);
      if (st.isFile()) {
        return {
          filePath: candidate,
          size: st.size,
          mtimeMs: st.mtimeMs,
          mimeType: getMimeType(candidate)
        };
      }
    } catch {
      // try next root
    }
  }
  return null;
}

export async function readLocalImageAsDataUri(imageUrl: string): Promise<string | null> {
  let clean: string[] | null = null;
  if (imageUrl.startsWith("/api/uploads/")) {
    clean = sanitizeSegments(imageUrl.slice("/api/uploads/".length).split("/"));
  } else if (imageUrl.startsWith("/")) {
    clean = sanitizeSegments(imageUrl.slice(1).split("/"));
  }
  if (!clean) return null;

  const found = await resolveUploadFile(clean);
  if (!found) return null;
  const buf = await readFile(found.filePath);
  return `data:${found.mimeType};base64,${buf.toString("base64")}`;
}

