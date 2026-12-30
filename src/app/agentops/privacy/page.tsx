import Link from "next/link";
import { linkStyles } from "@/components/styles";

export const metadata = { title: "AgentOps privacy policy" };

const sections = [
  [
    "What a trace contains",
    "When you use a Doorlist assistant, we record how it responded so we can investigate failures and improve reliability. A trace can include masked excerpts of messages, approval decisions, tool inputs and results, errors, timestamps, model and release details, usage and cost. We link traces to the relevant store and account.",
  ],
  [
    "Who can see traces",
    "Authorized Doorlist platform operators can inspect traces across stores. Store membership alone does not grant this access. We mask common personal details such as names, email addresses and phone numbers before saving traces. Other details, including someone else’s name or health information, may remain. Avoid sharing sensitive details in chat.",
  ],
  [
    "How booking verification works",
    "For new bookings made by the customer assistant, Doorlist records a link between the booking and the tool call that created it. This lets an operator check whether the booking was created and see its current status after a timeout. This check does not determine whether a payment went through.",
  ],
  [
    "What the AI investigator receives",
    "When an operator runs a live investigation, we send their question, summary counts and selected operational details through Vercel AI Gateway to the model provider. These details can include tool names, outcomes, durations, release identifiers and booking statuses. The investigator excludes chat bodies, raw tool inputs and outputs, and raw errors. Operators should keep personal information out of their questions.",
  ],
  [
    "Storage and access records",
    "Doorlist’s cleanup job removes saved chats after 90 days of inactivity. This cleanup leaves traces and booking records in place. We log operator access to lists, individual traces and investigations. We also store the operator’s time zone preference in a browser cookie for one year.",
  ],
  [
    "Questions and requests",
    "To request access, correction or deletion, contact Doorlist from your account email address. Include the store and approximate date so we can locate the record. Please leave out payment details and private chat content. We may need to verify your identity.",
  ],
];

export default function Privacy() {
  return (
    <div className="h-full overflow-y-auto bg-card">
      <article className="mx-auto max-w-3xl px-5 py-12 text-base sm:px-10">
        <Link href="/privacy" className={linkStyles}>
          ← Doorlist privacy policy
        </Link>
        <h1 className="mt-8 text-4xl font-bold tracking-tight">
          AgentOps privacy policy
        </h1>
        <p className="mt-4 text-lg leading-8">
          AgentOps helps Doorlist operators investigate how the customer and
          event assistants behave. This page explains what happens to the
          activity records we call traces.
        </p>
        {sections.map(([heading, body]) => (
          <section key={heading} className="mt-8">
            <h2 className="text-xl font-bold">{heading}</h2>
            <p className="mt-2 leading-7 text-soft">{body}</p>
          </section>
        ))}
        <p className="mt-6 border-t border-line pt-6">
          Contact Doorlist at{" "}
          <a href="mailto:me@tungv.com" className={linkStyles}>
            me@tungv.com
          </a>
          .
        </p>
      </article>
    </div>
  );
}
