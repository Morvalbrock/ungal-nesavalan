import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { resolveUploadFile } from "@/server/storage/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path: segments } = await params;
  const resolved = await resolveUploadFile(segments);
  if (!resolved) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const etag = `"${resolved.size.toString(16)}-${Math.floor(resolved.mtimeMs).toString(16)}"`;
  if (req.headers.get("if-none-match") === etag) {
    return new NextResponse(null, {
      status: 304,
      headers: {
        ETag: etag,
        "Cache-Control": "public, max-age=31536000, immutable"
      }
    });
  }

  const data = await readFile(resolved.filePath);
  return new NextResponse(data, {
    status: 200,
    headers: {
      "Content-Type": resolved.mimeType,
      "Content-Length": String(resolved.size),
      ETag: etag,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

