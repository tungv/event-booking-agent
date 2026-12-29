"use client";

import { useState } from "react";
import { twMerge } from "tailwind-merge";
import { PrimaryButton } from "@/components/button";
import { CopyEndpoint } from "@/components/copy-endpoint";
import { linkStyles, panelStyles } from "@/components/styles";

export function AgentSetup({
  openai,
  slug,
  personal,
  management,
}: {
  openai: boolean;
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
                className={twMerge(
                  panelStyles,
                  "cursor-pointer p-4 has-checked:border-curtain has-checked:ring-1 has-checked:ring-curtain",
                )}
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
        openai={openai}
        key={url}
        url={url}
        name={`doorlist-${slug}${owner ? "" : "-bookings"}`}
        owner={owner}
      />
    </>
  );
}

function SetupActions({
  openai,
  url,
  name,
  owner,
}: {
  openai: boolean;
  url: string;
  name: string;
  owner: boolean;
}) {
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState(false);
  const app = openai ? "ChatGPT" : "Claude";
  const cli = openai ? "Codex" : "Claude Code";
  const destination = openai
    ? "https://chatgpt.com/#settings/Connectors"
    : "https://claude.ai/customize/connectors";
  const command = openai
    ? `codex mcp add ${name} --url ${url}`
    : `claude mcp add --transport http --scope user ${name} ${url} && claude mcp login ${name}`;
  async function connect() {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      setManual(true);
      setMessage(`Copy the server URL below, then open ${app}.`);
      return;
    }
    setMessage(`Server URL copied. Paste it into ${app}.`);
    window.open(destination, "_blank", "noopener,noreferrer");
  }
  return (
    <>
      <section className={twMerge(panelStyles, "mt-6 p-5 sm:p-6")}>
        <h2 className="font-display text-xl font-semibold">{app}</h2>
        <p className="mt-1 text-sm text-soft">
          {openai ? "ChatGPT on the web" : "Web, Desktop and Cowork"}
        </p>
        <ol className="my-4 list-decimal space-y-2 pl-5">
          <li>
            Open {app} with the button below. It copies the{" "}
            {owner ? "owner" : "personal bookings"} URL.
          </li>
          <li>
            {openai ? (
              <>
                In <strong>Settings → Apps → Create</strong>, name the app
                Doorlist and paste the MCP server URL.
              </>
            ) : (
              <>
                Choose <strong>+ Add → Add custom connector</strong>, paste the
                URL and select <strong>Continue</strong>.
              </>
            )}
          </li>
          <li>
            Choose OAuth{!openai && " and Automatic registration (DCR)"}.{" "}
            {openai ? "Create the app" : "Add the connector"}, select Connect
            and sign in with your own Doorlist account. Review the store and
            permissions before allowing access.
          </li>
        </ol>
        <PrimaryButton type="button" onClick={connect}>
          Copy URL and open {app} ↗
        </PrimaryButton>
        <output className="mt-2 block text-sm text-soft empty:hidden">
          {message}
        </output>
        {message && (
          <a
            className={twMerge(linkStyles, "text-sm")}
            href={destination}
            target="_blank"
            rel="noreferrer"
          >
            Open {app} settings ↗
          </a>
        )}
        <p className="mt-4 text-sm text-soft">
          {openai
            ? "If Create is missing, check developer mode and your workspace’s app permissions."
            : "On Team or Enterprise, an administrator may need to add Doorlist first. Each person then connects their own account."}{" "}
          <a
            className={linkStyles}
            href={
              openai
                ? "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt"
                : "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp"
            }
            target="_blank"
            rel="noreferrer"
          >
            Setup help ↗
          </a>
        </p>
        {manual && <CopyEndpoint url={url} label="server URL" />}
      </section>
      <details className={twMerge(panelStyles, "mt-4 p-5")}>
        <summary className="cursor-pointer font-semibold">{cli}</summary>
        <p className="mt-3 text-soft">
          Run this command in your terminal and follow the browser prompts. To
          sign in again, run{" "}
          <code className="break-all">
            {openai ? "codex" : "claude"} mcp login {name}
          </code>
          .
        </p>
        <CopyEndpoint url={command} label={`${cli} command`} command />
      </details>
      <details className={twMerge(panelStyles, "mt-4 p-5")}>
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
