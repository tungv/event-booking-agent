import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import { fontVariables } from "@/app/fonts";
import { Toaster } from "@/components/toaster";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Doorlist", template: "%s · Doorlist" },
  description: "Find an event, book your seats, and change your mind later.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${fontVariables} has-[[data-landing]]:scroll-pt-32 scrolling:min-[761px]:has-[[data-landing]]:scroll-pt-18`}
    >
      <body className="[--assistant-width:clamp(23rem,32vw,30rem)] lg:has-[[data-assistant][data-open]]:mr-(--assistant-width)">
        <ClerkProvider
          signInUrl="/sign-in"
          signUpUrl="/sign-up"
          signInFallbackRedirectUrl="/"
          signUpFallbackRedirectUrl="/"
          afterSignOutUrl="/"
          appearance={{ variables: { colorPrimary: "#8c1c3a" } }}
        >
          {children}
          <Toaster />
        </ClerkProvider>
      </body>
    </html>
  );
}
