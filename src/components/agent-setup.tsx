"use client";

import { useState } from "react";
import { CopyEndpoint } from "@/components/copy-endpoint";

export function AgentSetup({
  slug,
  personal,
  management,
}: {
  slug: string;
  personal: string;
  management: string | null;
}) {
  const [owner, setOwner] = useState(false);
  const url = owner && management ? management : personal;
  return (
    <>
      {management && (
        <fieldset id="owner" className="mt-6 scroll-mt-6">
          <legend className="font-semibold">
            Choose what your agent can do
          </legend>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {[false, true].map((isOwner) => (
              <label
                key={String(isOwner)}
                className="panel cursor-pointer p-4 has-checked:border-curtain has-checked:ring-1 has-checked:ring-curtain"
              >
                <span className="flex items-center gap-2 font-semibold">
                  <input
                    type="radio"
                    name="permission"
                    checked={owner === isOwner}
                    onChange={() => setOwner(isOwner)}
                    className="size-4 accent-curtain"
                  />
                  {isOwner ? "Owner access" : "Personal bookings"}
                </span>
                <span className="mt-2 block text-sm text-soft">
                  {isOwner
                    ? "Personal bookings plus drafts, publishing, scheduling and cancelling events."
                    : "View, book, change or cancel your own reservations and request refunds."}
                </span>
              </label>
            ))}
          </div>
          {owner && (
            <p className="mt-3 text-sm font-medium text-curtain-deep">
              Cancelling an event also cancels the affected reservations.
            </p>
          )}
        </fieldset>
      )}
      {!management && (
        <p className="mt-3 text-soft">
          Your agent can view, book, change or cancel your reservations and
          request refunds. You complete payment yourself.
        </p>
      )}
      <SetupActions
        key={url}
        url={url}
        name={`doorlist-${slug}${owner ? "" : "-bookings"}`}
        owner={owner}
      />
    </>
  );
}

function SetupActions({
  url,
  name,
  owner,
}: {
  url: string;
  name: string;
  owner: boolean;
}) {
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState(false);
  const command = `claude mcp add --transport http --scope user ${name} ${url} && claude mcp login ${name}`;
  async function connect() {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      setManual(true);
      setMessage("Copy the server URL below, then open Claude.");
      return;
    }
    setMessage(
      "Server URL copied. Paste it into Claude’s custom connector form.",
    );
    window.open(
      "https://claude.ai/customize/connectors",
      "_blank",
      "noopener,noreferrer",
    );
  }
  return (
    <>
      <section className="panel mt-6 p-5 sm:p-6">
        <h2 className="font-display text-xl font-semibold">Claude</h2>
        <p className="mt-1 text-sm text-soft">Web, Desktop and Cowork</p>
        <ol className="my-4 list-decimal space-y-2 pl-5">
          <li>
            Open Claude with the button below. It copies the{" "}
            {owner ? "owner" : "personal bookings"} URL.
          </li>
          <li>
            Choose <strong>+ Add → Add custom connector</strong> and paste.
          </li>
          <li>
            Continue with OAuth, then sign in to Doorlist and review access.
          </li>
        </ol>
        <button type="button" className="btn btn-primary" onClick={connect}>
          Copy URL and open Claude ↗
        </button>
        <output className="mt-2 block text-sm text-soft empty:hidden">
          {message}
        </output>
        {message && (
          <a
            className="link text-sm"
            href="https://claude.ai/customize/connectors"
            target="_blank"
            rel="noreferrer"
          >
            Open Claude connectors ↗
          </a>
        )}
        {manual && <CopyEndpoint url={url} label="server URL" />}
      </section>
      <details className="panel mt-4 p-5">
        <summary className="cursor-pointer font-semibold">Claude Code</summary>
        <p className="mt-3 text-soft">
          Run this in your terminal to add Doorlist across your projects and
          sign in. If already installed, run{" "}
          <code className="break-all">claude mcp login {name}</code>.
        </p>
        <CopyEndpoint url={command} label="Claude Code command" command />
      </details>
      <details className="panel mt-4 p-5">
        <summary className="cursor-pointer font-semibold">
          Other MCP clients
        </summary>
        <p className="mt-3 text-soft">
          Add a remote server using Streamable HTTP and OAuth.
        </p>
        <CopyEndpoint url={url} label="MCP server URL" />
      </details>
      <p className="mt-5 text-sm text-soft">
        After connecting, try “
        {owner
          ? "List my upcoming events and drafts."
          : "What can I book this week?"}
        ”
      </p>
    </>
  );
}
