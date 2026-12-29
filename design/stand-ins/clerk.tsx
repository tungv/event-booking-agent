"use client";

import { useSearchParams } from "next/navigation";
import {
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
/**
 * Replaces @clerk/nextjs. The sign-in page lists people to be, instead of
 * Clerk's form. That form is Clerk's own, so there's nothing in it to design.
 */
import { linkStyles, panelStyles } from "@/components/styles";
import type { Person } from "../server";
import { defaultViewer, nobody, viewerCookie } from "./viewer";

function readViewer(): string {
  const [, value] =
    document.cookie.match(new RegExp(`(?:^|; )${viewerCookie}=([^;]*)`)) ?? [];
  return value ? decodeURIComponent(value) : defaultViewer;
}

const never = () => () => {};

/** Nothing until the page has hydrated, just like Clerk. */
const useViewer = () => useSyncExternalStore(never, readViewer, () => null);

export function ClerkProvider({ children }: { children: ReactNode }) {
  return children;
}

export function Show({
  when,
  children,
}: {
  when: "signed-in" | "signed-out";
  children: ReactNode;
}) {
  const viewer = useViewer();
  if (!viewer) return null;
  return (viewer === nobody) === (when === "signed-out") ? children : null;
}

export function UserButton() {
  const viewer = useViewer() ?? "";
  return (
    <a
      href="/sign-in"
      title={`Signed in as ${viewer}`}
      className="grid size-7 place-items-center rounded-full bg-ink text-xs font-semibold text-white uppercase"
    >
      {viewer[0]}
    </a>
  );
}

export function SignIn() {
  const target = useSearchParams().get("redirect_url") ?? "/";
  const viewer = useViewer();
  const [people, setPeople] = useState<Person[]>([]);
  useEffect(() => {
    fetch("/__design/people")
      .then((response) => response.json())
      .then(setPeople);
  }, []);

  const as = (id: string) => {
    const url = new URL(target, window.location.origin);
    url.searchParams.set("as", id);
    return url.pathname + url.search;
  };
  const choices = [
    ...people,
    { id: "stranger", name: "Someone new", stores: ["no account yet"] },
    { id: nobody, name: "Nobody", stores: ["signed out"] },
  ];
  return (
    <div className={`${panelStyles} w-full max-w-md p-6`}>
      <h1 className="font-display text-xl font-semibold">Who are you?</h1>
      <p className="mt-1 text-sm text-soft">
        Design mode has no passwords. You can also add ?as=name to any address.
      </p>
      <ul className="mt-4 divide-y divide-line">
        {choices.map(({ id, name, stores }) => (
          <li key={id} className="py-2.5">
            <a
              href={viewer ? as(id) : undefined}
              aria-current={id === viewer ? "true" : undefined}
              className={`${linkStyles} font-medium wrap-anywhere`}
            >
              {name}
            </a>{" "}
            <span className="font-mono text-sm text-soft">{id}</span>
            <span className="block truncate text-sm text-soft">
              {stores.join(", ")}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export const SignUp = SignIn;

export function OAuthConsent() {
  return (
    <section className="w-full max-w-sm rounded-2xl bg-card p-7 shadow-sm">
      <h2 className="text-center text-xl font-semibold">Example agent</h2>
      <p className="my-5 text-soft">
        Clerk shows the requesting app, account and profile permissions here.
        Consent is disabled in design mode.
      </p>
      <div className="flex gap-3">
        <button
          type="button"
          disabled
          className="flex-1 rounded-lg border border-line p-2"
        >
          Deny
        </button>
        <button
          type="button"
          disabled
          className="flex-1 rounded-lg bg-curtain p-2 text-white"
        >
          Allow
        </button>
      </div>
    </section>
  );
}
