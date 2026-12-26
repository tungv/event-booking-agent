"use client";
import { useRef, useState } from "react";

export function CopyEndpoint({ url, label }: { url: string; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Copied");
    } catch {
      input.current?.select();
      setMessage("Select Copy on your device to copy the highlighted URL.");
    }
  }
  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2">
        <input
          ref={input}
          aria-label={label}
          readOnly
          value={url}
          onFocus={(e) => e.target.select()}
          className="min-w-0 flex-1 basis-60 rounded-lg border border-line bg-paper px-3 py-2 font-mono text-sm"
        />
        <button
          type="button"
          className="btn btn-primary"
          onClick={copy}
          aria-label={`Copy ${label}`}
        >
          Copy URL
        </button>
      </div>
      <output className="block text-sm text-open empty:hidden mt-2">
        {message}
      </output>
    </div>
  );
}
