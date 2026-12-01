"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  SUBMISSION_ACCEPT,
  SUBMISSION_ALLOWED_LABEL,
  SUBMISSION_MAX_BYTES,
  SUBMISSION_MAX_MB,
  formatMb,
  submissionExt,
} from "@/lib/upload-limits";

type ExistingSubmission = {
  id: string;
  content: string;
  fileUrl: string | null;
  /** Link to the file; it signs a fresh storage link on every click. */
  fileLink: string | null;
  feedback: string | null;
  submittedAt: string;
  reviewed: boolean;
};

/** Thrown when the student presses Cancel mid-upload — not an error to show. */
class UploadCancelled extends Error {
  constructor() {
    super("cancelled");
    this.name = "UploadCancelled";
  }
}

/**
 * PUT a file straight to storage with upload progress. fetch() has no
 * upload progress events, and a 50 MB video on a phone connection can
 * take a minute, so XMLHttpRequest it is.
 */
function putWithProgress(
  url: string,
  file: File,
  contentType: string,
  onProgress: (pct: number) => void,
  register: (xhr: XMLHttpRequest | null) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    register(xhr);
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };
    xhr.onload = () => {
      register(null);
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      const text = xhr.responseText || "";
      if (xhr.status === 413 || /EntityTooLarge|exceeded the maximum/i.test(text)) {
        reject(
          new Error(
            `That file is over the ${SUBMISSION_MAX_MB} MB storage limit. Compress or trim it and try again.`,
          ),
        );
      } else {
        reject(new Error(`Upload failed (HTTP ${xhr.status}). Please try again.`));
      }
    };
    xhr.onerror = () => {
      register(null);
      reject(
        new Error(
          "The connection dropped during the upload. Check your signal and try again.",
        ),
      );
    };
    xhr.onabort = () => {
      register(null);
      reject(new UploadCancelled());
    };
    xhr.send(file);
  });
}

export default function PartSubmit({
  partId,
  existing,
  previewMode = false,
}: {
  partId: string;
  existing: ExistingSubmission | null;
  /** Admin "preview as student": show the form, upload/record nothing. */
  previewMode?: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const [content, setContent] = useState("");
  const [filePath, setFilePath] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<ExistingSubmission | null>(
    existing,
  );
  // After a submit we call router.refresh(), and the server re-renders this
  // part with the same submission plus its signed download link. Prefer
  // that server copy whenever it describes the submission we're showing,
  // so "View attached file" appears without a manual reload. If the student
  // has clicked "Submit a new response" (submitted === null) the form stays.
  const shown =
    submitted && existing && existing.id === submitted.id ? existing : submitted;

  function resetInput() {
    if (inputRef.current) inputRef.current.value = "";
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);

    // Instant checks before any network: type and size.
    const ext = submissionExt(file.name);
    if (!ext) {
      setError(
        `"${file.name}" isn't a file type we accept. Please upload ${SUBMISSION_ALLOWED_LABEL}.`,
      );
      resetInput();
      return;
    }
    if (file.size > SUBMISSION_MAX_BYTES) {
      setError(
        `That file is ${formatMb(file.size)}. The limit is ${SUBMISSION_MAX_MB} MB — compress or trim it and try again. If it's a video, exporting at 720p usually brings it well under the limit.`,
      );
      resetInput();
      return;
    }

    setUploading(true);
    setProgress(0);
    try {
      // 1. Ask the server for a one-shot upload address (it re-validates).
      const res = await fetch("/api/upload/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          size: file.size,
          folder: "submissions",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        signedUrl?: string;
        path?: string;
        contentType?: string;
        error?: string;
      };
      if (!res.ok || !data.signedUrl || !data.path) {
        throw new Error(
          data.error ?? `Could not prepare the upload (HTTP ${res.status}).`,
        );
      }

      // 2. Send the bytes straight to storage — never through our server.
      await putWithProgress(
        data.signedUrl,
        file,
        data.contentType ?? file.type ?? "application/octet-stream",
        setProgress,
        (xhr) => {
          xhrRef.current = xhr;
        },
      );

      setFilePath(data.path);
      setFileName(file.name);
    } catch (err) {
      if (!(err instanceof UploadCancelled)) {
        setError(err instanceof Error ? err.message : "Upload failed");
      }
    } finally {
      setUploading(false);
      setProgress(0);
      xhrRef.current = null;
      resetInput();
    }
  }

  function cancelUpload() {
    xhrRef.current?.abort();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (previewMode) return;
    if (!content.trim() && !filePath) {
      setError("Write a response or attach a file.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          partId,
          content: content.trim() || undefined,
          fileUrl: filePath,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Submission failed");
      }
      const data = await res.json();
      // Show the new submission straight away, file link included, and
      // refresh so the rest of the page catches up.
      setSubmitted({
        id: data.id,
        content: data.content,
        fileUrl: data.fileUrl,
        fileLink: data.fileUrl ? `/api/submissions/${data.id}/file?download=1` : null,
        feedback: null,
        submittedAt: data.submittedAt,
        reviewed: data.reviewed,
      });
      setContent("");
      setFilePath(null);
      setFileName(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed");
    } finally {
      setLoading(false);
    }
  }

  if (shown) {
    return (
      <div className="rounded-xl border border-brand-success/30 bg-brand-success/5 p-6">
        <div className="flex items-center gap-2 mb-3">
          <svg
            className="w-5 h-5 text-brand-success"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M4.5 12.75l6 6 9-13.5"
            />
          </svg>
          <p className="text-sm font-medium text-brand-success">
            Submitted{" "}
            {new Date(shown.submittedAt).toLocaleDateString("en-IE", {
              day: "numeric",
              month: "long",
            })}
          </p>
        </div>

        {shown.content && (
          <p className="text-sm text-brand-primary/80 whitespace-pre-wrap">
            {shown.content}
          </p>
        )}

        {shown.fileLink && (
          <a
            href={shown.fileLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 mt-3 text-sm text-brand-sage hover:text-brand-sage-dark"
          >
            <svg
              className="w-4 h-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.5}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"
              />
            </svg>
            View attached file
          </a>
        )}

        {shown.feedback && (
          <div className="mt-4 pt-4 border-t border-brand-success/30">
            <p className="text-xs tracking-wider uppercase text-brand-sage mb-1">
              Feedback from the balance team
            </p>
            <p className="text-sm text-brand-primary/90 whitespace-pre-wrap">
              {shown.feedback}
            </p>
          </div>
        )}

        <p className="text-xs text-brand-muted mt-4">
          {shown.reviewed
            ? "Reviewed by the balance team."
            : "Awaiting review by the balance team."}
        </p>
        <button
          onClick={() => setSubmitted(null)}
          className="mt-4 text-sm text-brand-sage hover:text-brand-primary transition-colors"
        >
          Submit a new response
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        rows={8}
        className="w-full px-4 py-3 rounded-lg border border-brand-border bg-background text-brand-primary placeholder:text-brand-muted/50 resize-none focus:border-brand-sage transition-colors"
        placeholder="Write your reflective response here... (optional if you're attaching a file)"
      />

      <div>
        <p className="text-xs tracking-wider uppercase text-brand-muted mb-2">
          Attach a file (optional — {SUBMISSION_ALLOWED_LABEL}, up to{" "}
          {SUBMISSION_MAX_MB} MB)
        </p>
        {fileName ? (
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-brand-surface rounded-lg border border-brand-border">
            <span className="text-sm text-brand-primary truncate">
              {fileName}
            </span>
            <button
              type="button"
              onClick={() => {
                setFilePath(null);
                setFileName(null);
              }}
              className="text-xs text-brand-muted hover:text-brand-primary shrink-0"
              disabled={loading}
            >
              Remove
            </button>
          </div>
        ) : uploading ? (
          <div
            className="px-4 py-3 bg-brand-surface rounded-lg border border-brand-border"
            role="status"
            aria-live="polite"
          >
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-brand-primary">
                Uploading… {progress}%
              </span>
              <button
                type="button"
                onClick={cancelUpload}
                className="text-xs text-brand-muted hover:text-brand-primary shrink-0"
              >
                Cancel
              </button>
            </div>
            <div
              className="mt-2 h-1.5 w-full rounded-full bg-brand-border overflow-hidden"
              aria-hidden
            >
              <div
                className="h-full bg-brand-sage transition-[width] duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="text-xs text-brand-muted mt-2">
              Keep this page open until the upload finishes.
            </p>
          </div>
        ) : (
          <input
            ref={inputRef}
            type="file"
            onChange={handleFile}
            accept={SUBMISSION_ACCEPT}
            disabled={loading || previewMode}
            title={previewMode ? "Disabled in preview" : undefined}
            className="block w-full text-sm text-brand-primary file:mr-3 file:py-2 file:px-4 file:rounded-full file:border-0 file:bg-brand-sage file:text-white file:cursor-pointer file:hover:bg-brand-sage-dark disabled:opacity-50"
          />
        )}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex items-center justify-end">
        <button
          type="submit"
          disabled={
            loading || uploading || previewMode || (!content.trim() && !filePath)
          }
          title={previewMode ? "Disabled in preview — nothing is recorded" : undefined}
          className="px-6 py-2.5 bg-brand-primary text-white text-sm tracking-wider uppercase rounded-full hover:bg-brand-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading
            ? "Submitting..."
            : previewMode
              ? "Preview — not recorded"
              : "Submit response"}
        </button>
      </div>
    </form>
  );
}
