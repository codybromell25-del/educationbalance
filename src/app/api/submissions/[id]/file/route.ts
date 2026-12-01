import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { downloadFilename, getSignedUrl } from "@/lib/storage";
import { NextResponse } from "next/server";

/**
 * Opens a submission's attached file.
 *
 * Pages link here rather than to a storage link signed when the page was
 * drawn. Those expired an hour later, so an admin working through the
 * Submissions page, or a student reopening an old tab, got storage's
 * `"exp" claim timestamp check failed` error. This signs a fresh link at
 * the moment of the click and sends the browser on to it.
 *
 * Only the student who submitted it and admins can open it.
 *
 *   GET /api/submissions/<id>/file              opens it in the tab (admins)
 *   GET /api/submissions/<id>/file?download=1   saves it with a readable name
 */

// Long enough to watch a long video without the link running out mid-play.
const LINK_SECONDS = 6 * 60 * 60;

const noStore = (res: NextResponse) => {
  // Never let a browser reuse the redirect: the link it points to expires.
  res.headers.set("Cache-Control", "private, no-store");
  return res;
};

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  const { id } = await params;

  const submission = await prisma.submission.findUnique({
    where: { id },
    select: { userId: true, fileUrl: true, part: { select: { title: true } } },
  });
  if (
    !submission?.fileUrl ||
    (submission.userId !== session.user.id && session.user.role !== "ADMIN")
  ) {
    return new NextResponse("File not found.", { status: 404 });
  }

  // Older rows may hold a full URL instead of a storage path.
  if (/^https?:\/\//i.test(submission.fileUrl)) {
    return noStore(NextResponse.redirect(submission.fileUrl, 302));
  }

  const download = new URL(req.url).searchParams.has("download")
    ? downloadFilename(`${submission.part.title}-submission`, submission.fileUrl)
    : undefined;

  try {
    const url = await getSignedUrl(submission.fileUrl, LINK_SECONDS, download);
    return noStore(NextResponse.redirect(url, 302));
  } catch (e) {
    console.error("[submission file] signing failed:", e);
    return new NextResponse("Couldn't open the file just now. Please try again.", {
      status: 502,
    });
  }
}
