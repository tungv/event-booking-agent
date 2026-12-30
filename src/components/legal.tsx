import Link from "next/link";
import { linkStyles } from "@/components/styles";
import { SiteHeader } from "./site-header";

export function LegalLinks() {
  return (
    <footer className="mx-auto flex max-w-5xl flex-wrap justify-center gap-6 border-t border-line px-4 py-6 text-sm">
      <Link className={linkStyles} href="/privacy">
        Privacy policy
      </Link>
      <Link className={linkStyles} href="/agentops/privacy">
        AgentOps privacy
      </Link>
      <Link className={linkStyles} href="/terms">
        Terms of service
      </Link>
    </footer>
  );
}

export function LegalPage({
  title,
  intro,
  sections,
}: {
  title: string;
  intro: string;
  sections: [string, string][];
}) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-5 py-12 sm:px-10 sm:py-16">
        <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
          {title}
        </h1>
        <p className="mt-3 text-sm text-soft">Effective December 28, 2026</p>
        <p className="mt-7 text-lg leading-relaxed">{intro}</p>
        {sections.map(([heading, body]) => (
          <section key={heading} className="mt-9">
            <h2 className="font-display text-2xl font-semibold">{heading}</h2>
            <p className="mt-2 leading-7 text-soft">{body}</p>
          </section>
        ))}
        <p className="mt-10 border-t border-line pt-6">
          Contact Doorlist at{" "}
          <a className={linkStyles} href="mailto:me@tungv.com">
            me@tungv.com
          </a>
          .
        </p>
      </main>
      <LegalLinks />
    </>
  );
}
