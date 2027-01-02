import { NextResponse } from "next/server";

import { isAuthenticated } from "@/lib/auth-server";

/**
 * Gates the app behind sign-in. The landing page at `/` is public: signed-out
 * visitors see it, signed-in users go to the chat. The session is read from the
 * httpOnly cookie; `isAuthenticated` refreshes it when stale.
 */
export async function proxy(request: Request) {
  const { pathname } = new URL(request.url);
  const isPublic = pathname === "/" || pathname === "/signin" || pathname.startsWith("/api/auth/");

  if (await isAuthenticated()) {
    if (pathname === "/" || pathname === "/signin") {
      return NextResponse.redirect(new URL("/chat", request.url));
    }
    return;
  }
  if (!isPublic) {
    return NextResponse.redirect(new URL("/signin", request.url));
  }
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
