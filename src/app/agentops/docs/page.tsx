import Image from "next/image";
import Link from "next/link";
import { type ReactNode, Suspense } from "react";
import { linkStyles } from "@/components/styles";
import { requireOperator } from "@/lib/session";

export const metadata = { title: "AgentOps manual" };

const chapters = [
  ["overview", "Measure the problem", "Overview"],
  ["tools", "Find the failing tool", "Tools"],
  ["trace", "Read a conversation", "Conversations"],
  ["investigator", "Check booking outcomes", "AI investigator"],
  ["follow-up", "Follow up safely"],
] as const;

function Chapter({
  chapter,
  children,
  caption,
}: {
  chapter: (typeof chapters)[number];
  children: ReactNode;
  caption?: string;
}) {
  const [id, title, label] = chapter;
  const src = `/agentops/${id}.png`;
  return (
    <section
      id={id}
      className="scroll-mt-6 space-y-4 border-t border-line py-9"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-2xl font-bold tracking-tight">{title}</h2>
        {label && (
          <Link
            className={`text-sm ${linkStyles}`}
            href={
              id === "trace"
                ? "/agentops?view=problems"
                : `/agentops?section=${id}`
            }
          >
            Open {label} ↗
          </Link>
        )}
      </div>
      {children}
      {caption && (
        <figure className="pt-2">
          <a
            className="block cursor-zoom-in overflow-hidden rounded-xl border border-line shadow-sm"
            href={src}
            target="_blank"
            rel="noreferrer"
            aria-label={`Enlarge ${label} screenshot in a new tab`}
          >
            <Image
              src={src}
              alt={caption}
              width={1200}
              height={id === "investigator" ? 1000 : 760}
              loading={id === "overview" ? "eager" : "lazy"}
              unoptimized
              className="h-auto w-full"
            />
          </a>
          <figcaption className="mt-3 text-sm text-soft">{caption}</figcaption>
        </figure>
      )}
    </section>
  );
}

export default function Manual() {
  return (
    <Suspense fallback={null}>
      <Guide />
    </Suspense>
  );
}

async function Guide() {
  await requireOperator();
  return (
    <div id="top" className="h-full overflow-y-auto bg-card">
      <header className="bg-stage text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-10">
          <Link
            href="/agentops"
            className="font-semibold text-white hover:underline"
          >
            ← AgentOps
          </Link>
          <Link
            href="/agentops/privacy"
            className="text-stage-soft hover:underline"
          >
            Privacy policy
          </Link>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl items-start gap-8 px-5 py-8 sm:px-10 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-14 lg:py-14">
        <nav
          aria-label="On this page"
          className="grid gap-3 lg:sticky lg:top-10"
        >
          <strong className="text-xs tracking-widest text-soft uppercase">
            On this page
          </strong>
          {chapters.map(([id, title], index) => (
            <a
              key={id}
              href={`#${id}`}
              className="flex gap-3 hover:text-curtain hover:underline"
            >
              <span className="text-curtain tabular-nums">0{index + 1}</span>
              {title}
            </a>
          ))}
        </nav>
        <article className="min-w-0 text-base leading-7">
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
            AgentOps manual
          </h1>
          <p className="mt-4 text-lg leading-8">
            A customer approves a reservation. The booking tool times out. Did
            the booking go through? Follow the evidence from the weekly totals
            to the individual booking record.
          </p>
          <p className="my-6 rounded-lg bg-paper p-4 text-sm leading-6 text-soft">
            These screenshots use a synthetic incident at Saigon Supper Club in
            design mode. Select any image to enlarge it. Workspace links open
            real views with default filters, so check the store and assistant
            before investigating.
          </p>
          <Chapter
            chapter={chapters[0]}
            caption="Of 70 conversations in seven days, 13 had a problem. Nine runs ended in failure."
          >
            <p>
              In <strong>Overview</strong>, select one store, the{" "}
              <strong>Customer</strong> assistant and <strong>7d</strong>. Check
              the time zone before comparing timestamps. Select{" "}
              <strong>With problems</strong> to open the affected conversations.
            </p>
            <p>
              A conversation can contain several runs. Each run records the
              steps taken to respond to a message or approval. One failed step
              counts the conversation as having a problem even if the assistant
              later answered.
            </p>
          </Chapter>
          <Chapter
            chapter={chapters[1]}
            caption="Seven approval requests were refused. Twelve booking calls failed."
          >
            <p>
              Open <strong>Tools</strong> and compare the approval row with the
              execution row. A refusal can mean a session sold out. A failure
              means the tool encountered a technical problem. Select{" "}
              <strong>Book seats</strong> and then <strong>Problems</strong> to
              narrow the list.
            </p>
          </Chapter>
          <Chapter
            chapter={chapters[2]}
            caption="Run 1 requested confirmation. In run 2 the customer approved, the call timed out and the booking was recorded."
          >
            <p>
              Open a conversation and choose <strong>First problem</strong>. Use
              the run buttons to see what happened before and after the fault.
              With a run button focused, use the left and right arrow keys to
              choose a run and Enter to jump to it.
            </p>
            <p>
              Expand <strong>Investigate session</strong> for the first problem
              and slowest step. <strong>Find similar failures</strong> searches
              the same store and assistant. The time filter limits the list,
              while an open session shows its full history.
            </p>
          </Chapter>
          <Chapter
            chapter={chapters[3]}
            caption="The scripted preview shows one verified creation and two unknown outcomes. Trace #2 ended with an answer."
          >
            <p>
              In <strong>AI investigator</strong>, select{" "}
              <strong>Verify bookings</strong>, review the question and choose{" "}
              <strong>Investigate</strong>. The investigator uses the store and
              assistant filters. It checks seven or 30 days independently of the
              list search, time range and status tabs.
            </p>
            <p>
              Read the purpose and result of each check in the timeline. A
              rejected submission may be corrected. Open each cited trace to
              check the interpretation. The server checks counts and citation
              references, but a shared release alone cannot establish a cause.
            </p>
            <div className="space-y-3 rounded-lg border-l-4 border-curtain bg-curtain-wash p-5">
              <p>
                <strong>Creation verified.</strong> The exact tool call created
                a booking. Check its current status. Pending still needs a
                decision, and confirmed does not prove payment.
              </p>
              <p>
                <strong>Outcome unknown.</strong> Older or incomplete traces may
                lack a receipt. Ask staff to check the booking record. Only
                attempt a new booking after verifying absence and obtaining
                fresh approval.
              </p>
            </div>
          </Chapter>
          <Chapter chapter={chapters[4]}>
            <p>
              <strong>Compare weeks</strong> checks the previous period. Repeat
              for another store to see whether the change is widespread. An
              empty period has no fault rate.
            </p>
            <p>
              <strong>Explain drop-off</strong> shows where people stopped. An
              unanswered confirmation counts after 30 minutes. The trace cannot
              establish why the person left.
            </p>
            <p>
              <strong>Draft a regression test</strong> produces a scenario for
              review. Copy it into your test workflow. AgentOps never saves or
              runs the draft.
            </p>
            <p>
              If no verified report appears, narrow the question or inspect the
              trace manually. Keep personal details out of questions and share
              links only with authorized operators.
            </p>
          </Chapter>
          <a href="#top" className={linkStyles}>
            Back to top ↑
          </a>
        </article>
      </div>
    </div>
  );
}
