import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { findMembership } from "@/data/accounts";
import { accountIdentity } from "@/lib/account-identity";
import { areaOf, mayEnter } from "@/lib/areas";

const isAssistant = (pathname: string) => pathname.endsWith("/admin/assistant");

/**
 * The first of two authorization layers. It turns people away from a store's
 * private pages before anything renders.
 *
 * It can't be the only one, because it only sees the URL. The store a server
 * action works on is an argument, so the owner of store A can pass this check at
 * /s/a/admin and send an action that names store B. The action looks up the
 * caller's role in the store it was given, and so does the database.
 */
export default clerkMiddleware(
  async (auth, request) => {
    const area = areaOf(request.nextUrl.pathname);
    if (!area) return;

    const { userId, redirectToSignIn } = await auth();
    if (!userId) {
      // A chat would follow the redirect, and take the sign-in page for an answer.
      if (area.kind === "support" || isAssistant(request.nextUrl.pathname)) {
        return NextResponse.json({ error: "Sign in first." }, { status: 401 });
      }
      return redirectToSignIn({ returnBackUrl: request.url });
    }

    if (area.kind === "admin") {
      const membership = await findMembership(
        area.store,
        accountIdentity(userId),
      );
      if (!mayEnter(area, membership?.role)) {
        // The assistant's chat is fetched, so it needs an answer it can read.
        return request.method === "GET" &&
          !isAssistant(request.nextUrl.pathname)
          ? NextResponse.rewrite(new URL("/no-access", request.url))
          : NextResponse.json({ error: "No access." }, { status: 403 });
      }
    }
  },
  { signInUrl: "/sign-in", signUpUrl: "/sign-up" },
);

export const config = {
  matcher: [
    // Everything except Next.js internals and static files.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
