"use client";

/**
 * Runs while the browser reads the page, so before it's painted. React warns
 * about scripts it renders in the browser, where they wouldn't run anyway.
 */
export function InlineScript({ code }: { code: string }) {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      // biome-ignore lint/security/noDangerouslySetInnerHtml: Our own code
      dangerouslySetInnerHTML={{ __html: code }}
    />
  );
}
