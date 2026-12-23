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
    <html lang="en" className={fontVariables}>
      <body>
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
