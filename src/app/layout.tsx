import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Bricolage_Grotesque, Geist } from "next/font/google";
import { Toaster } from "@/components/toaster";
import "./globals.css";

const body = Geist({
  subsets: ["latin", "latin-ext", "vietnamese"],
  variable: "--font-body",
});
const heading = Bricolage_Grotesque({
  subsets: ["latin", "vietnamese"],
  variable: "--font-heading",
});

export const metadata: Metadata = {
  title: { default: "Doorlist", template: "%s · Doorlist" },
  description: "Find an event, book your seats, and change your mind later.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${body.variable} ${heading.variable}`}>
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
