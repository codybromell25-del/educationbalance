/**
 * Student upload rules — shared by the submission form (browser) and the
 * API routes (server). Keep this file free of server-only imports.
 *
 * Files go browser → Supabase directly, so Vercel's 4.5 MB request cap no
 * longer applies. The effective ceiling is the Supabase project's
 * "Global file size limit" (dashboard → Storage → Settings), set to 1 GB
 * on 26 Nov 2026 (probed: 1000 MB accepted, 1100 MB rejected). Keep
 * SUBMISSION_MAX_MB below that setting so our own error message is the
 * one students see; if either changes, change the other and redeploy —
 * the form, the sign route and the error copy all read this constant.
 */

/** Accepted extensions → the content type we store them under. */
export const SUBMISSION_ALLOWED: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  mov: "video/quicktime",
  webm: "video/webm",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

/** For the file input's `accept` attribute. */
export const SUBMISSION_ACCEPT = Object.keys(SUBMISSION_ALLOWED)
  .map((ext) => `.${ext}`)
  .join(",");

/** Human list for error messages and helper text. */
export const SUBMISSION_ALLOWED_LABEL = "PDF, Word, MP4, MOV, WebM, PNG or JPG";

/** Per-file cap. See the note at the top before changing. */
export const SUBMISSION_MAX_MB = 1000;
export const SUBMISSION_MAX_BYTES = SUBMISSION_MAX_MB * 1024 * 1024;

/** Folders a student may upload into inside the private course-files bucket. */
export const SUBMISSION_FOLDERS = ["submissions", "hourlogs"] as const;
export type SubmissionFolder = (typeof SUBMISSION_FOLDERS)[number];

/**
 * Shape of every student-uploaded object path: <folder>/<uuid>.<ext>.
 * Matches what the old server-side upload produced too, so a submission
 * posted by a browser still running the previous JavaScript is accepted.
 */
export const SUBMISSION_PATH_RE = new RegExp(
  `^(${SUBMISSION_FOLDERS.join("|")})/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(${Object.keys(SUBMISSION_ALLOWED).join("|")})$`,
);

/** Lower-cased extension of a filename if it is one we accept, else null. */
export function submissionExt(filename: string): string | null {
  const ext = filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return ext && SUBMISSION_ALLOWED[ext] ? ext : null;
}

export function formatMb(bytes: number): string {
  const mb = bytes / 1024 / 1024;
  return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
}
