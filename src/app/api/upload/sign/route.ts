import { auth } from "@/lib/auth";
import { createStudentUploadUrl } from "@/lib/storage";
import {
  SUBMISSION_ALLOWED,
  SUBMISSION_ALLOWED_LABEL,
  SUBMISSION_FOLDERS,
  SUBMISSION_MAX_BYTES,
  SUBMISSION_MAX_MB,
  formatMb,
  submissionExt,
  type SubmissionFolder,
} from "@/lib/upload-limits";
import { NextResponse } from "next/server";

/**
 * Step 1 of a student file upload (submission attachments, hour-log
 * evidence). The browser sends the file's name and size; we validate and
 * hand back a one-shot signed URL it PUTs the bytes to directly — Supabase,
 * not Vercel — so the 4.5 MB request cap that broke video uploads no
 * longer applies. Step 2 is the browser's PUT; step 3 is POST
 * /api/submissions with the returned path, which re-checks the path shape
 * and that the object really exists before recording it.
 */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as {
    filename?: unknown;
    size?: unknown;
    folder?: unknown;
  } | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const filename =
    typeof body.filename === "string" ? body.filename.trim().slice(0, 200) : "";
  const size = typeof body.size === "number" ? body.size : NaN;
  const folder: SubmissionFolder =
    typeof body.folder === "string" &&
    (SUBMISSION_FOLDERS as readonly string[]).includes(body.folder)
      ? (body.folder as SubmissionFolder)
      : "submissions";

  const ext = submissionExt(filename);
  if (!ext) {
    return NextResponse.json(
      { error: `That file type isn't accepted. Please upload ${SUBMISSION_ALLOWED_LABEL}.` },
      { status: 400 },
    );
  }
  if (!Number.isFinite(size) || size <= 0) {
    return NextResponse.json({ error: "Invalid file size" }, { status: 400 });
  }
  if (size > SUBMISSION_MAX_BYTES) {
    return NextResponse.json(
      {
        error: `That file is ${formatMb(size)}. The limit is ${SUBMISSION_MAX_MB} MB — compress or trim it and try again.`,
      },
      { status: 413 },
    );
  }

  try {
    const { signedUrl, path } = await createStudentUploadUrl(folder, ext);
    console.log(
      `[upload/sign] ${session.user.email} → ${path} ("${filename}", ${size} bytes)`,
    );
    return NextResponse.json({
      signedUrl,
      path,
      contentType: SUBMISSION_ALLOWED[ext],
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Could not prepare upload";
    console.error("[upload/sign]", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
