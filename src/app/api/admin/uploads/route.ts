import { NextResponse } from "next/server";
import { getSession } from "@/features/auth/session";
import {
  ALLOWED_UPLOAD_MIME,
  UPLOAD_FOLDERS,
  saveUploadedImage
} from "@/server/storage/uploads";

// Admin image uploads — persisted to Hostinger / server disk under UPLOAD_DIR
// (defaults to ./uploads/<folder>/) and served via /api/uploads/<folder>/<file>.
// Response shape ({ url }) is unchanged so all admin forms work seamlessly.

export const runtime = "nodejs";

const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(req: Request) {
  const session = await getSession();
  if (!session || (session.role !== "admin" && session.role !== "super_admin")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "no_file" }, { status: 400 });
  }

  const ext = ALLOWED_UPLOAD_MIME.get(file.type);
  if (!ext) {
    return NextResponse.json({ error: "unsupported_type" }, { status: 415 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "file_too_large" }, { status: 413 });
  }

  const folderKey = (form.get("folder") ?? "products").toString();
  if (!UPLOAD_FOLDERS.has(folderKey)) {
    return NextResponse.json({ error: "invalid_folder" }, { status: 400 });
  }

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const { url } = await saveUploadedImage(bytes, folderKey, ext);
    return NextResponse.json({ url });
  } catch (err) {
    console.error("hostinger disk upload failed", err);
    return NextResponse.json({ error: "upload_failed" }, { status: 500 });
  }
}
