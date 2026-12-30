/**
 * Replaces @clerk/nextjs/server. `?as=<person>` on any URL signs that person in,
 * and `?as=nobody` signs out. Any name works. See `people` in ../state.ts.
 */
import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import type { Person } from "../server";
import { defaultViewer, nobody, viewerCookie } from "./viewer";

type Cookies = { get(name: string): { value: string } | undefined };

function userIdFrom(jar: Cookies): string | null {
  const viewer = jar.get(viewerCookie)?.value ?? defaultViewer;
  return viewer === nobody ? null : viewer;
}

export async function auth() {
  return { userId: userIdFrom(await cookies()) };
}

export async function currentUser() {
  const { userId } = await auth();
  if (!userId) return null;
  const response = await fetch(
    `${process.env.DESIGN_SERVER}/people/${encodeURIComponent(userId)}`,
  );
  const person: Person = await response.json();
  return {
    id: person.id,
    fullName: person.name,
    username: null,
    primaryEmailAddress: {
      emailAddress: person.email,
      verification: { status: "verified" },
    },
  };
}

type Auth = () => Promise<{
  userId: string | null;
  redirectToSignIn: (options: { returnBackUrl: string }) => Response;
}>;

export function clerkMiddleware(
  handler: (auth: Auth, request: NextRequest) => Promise<Response | undefined>,
  { signInUrl }: { signInUrl: string },
) {
  return async (request: NextRequest) => {
    // Every request comes through here first. When there's a mistake in
    // design/current.json, this explains it on whatever page was asked for.
    const version = await fetch(`${process.env.DESIGN_SERVER}/version`);
    if (!version.ok) {
      return new NextResponse(await version.text(), { status: 500 });
    }
    const url = request.nextUrl.clone();
    const as = url.searchParams.get("as");
    if (as) {
      url.searchParams.delete("as");
      const response = NextResponse.redirect(url);
      response.cookies.set(viewerCookie, as);
      return response;
    }
    const session: Awaited<ReturnType<Auth>> = {
      userId: userIdFrom(request.cookies),
      redirectToSignIn({ returnBackUrl }) {
        const target = new URL(signInUrl, request.url);
        target.searchParams.set("redirect_url", returnBackUrl);
        return NextResponse.redirect(target);
      },
    };
    return (await handler(async () => session, request)) ?? NextResponse.next();
  };
}

// Disposable design identities only. Bind each simulated grant to its own URL.
export async function clerkClient() {
  return {
    async authenticateRequest(
      request: Request,
      { audience }: { audience: string },
    ) {
      const header = request.headers.get("authorization");
      const userId = ["owner", "customer", "newcomer"].find(
        (person) =>
          header === `Bearer design-${person}-${new URL(audience).pathname}`,
      );
      return { toAuth: () => ({ userId }) };
    },
    users: {
      async getUser(id: string) {
        return {
          fullName: id,
          username: id,
          primaryEmailAddress: { emailAddress: `${id}@example.test` },
        };
      },
    },
  };
}
