"use client";
import { useRef, useState } from "react";
import { PrimaryButton } from "@/components/button";

export function CopyEndpoint({
  url,
  label,
  command = false,
}: {
  url: string;
  label: string;
  command?: boolean;
}) {
  const input = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const [message, setMessage] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Copied");
    } catch {
      input.current?.select();
      setMessage("Select Copy on your device to copy the highlighted text.");
    }
  }
  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2">
        {command ? (
          <textarea
            rows={5}
            readOnly
            value={url}
            aria-label={label}
            onFocus={(e) => e.target.select()}
            className="w-full rounded-lg border border-line bg-paper p-3 font-mono text-sm"
            ref={(node) => {
              input.current = node;
            }}
          />
        ) : (
          <input
            ref={(node) => {
              input.current = node;
            }}
            aria-label={label}
            readOnly
            value={url}
            onFocus={(e) => e.target.select()}
            className="min-w-0 flex-1 basis-60 rounded-lg border border-line bg-paper px-3 py-2 font-mono text-sm"
          />
        )}
        <PrimaryButton
          type="button"
          onClick={copy}
          aria-label={`Copy ${label}`}
        >
          {command ? "Copy command" : "Copy URL"}
        </PrimaryButton>
      </div>
      <output className="block text-sm text-open empty:hidden mt-2">
        {message}
      </output>
    </div>
  );
}
