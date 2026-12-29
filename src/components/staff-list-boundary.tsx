"use client";

import { catchError, type ErrorInfo } from "next/error";
import { useTransition } from "react";
import { twMerge } from "tailwind-merge";
import { PrimaryButton } from "@/components/button";
import { panelStyles } from "@/components/styles";

export const StaffListBoundary = catchError(function ListFailure(
  { name }: { name: string },
  { retry }: ErrorInfo,
) {
  const [pending, startTransition] = useTransition();
  return (
    <div role="alert" className={twMerge(panelStyles, "p-6")}>
      <h2 className="text-lg font-semibold">Couldn’t load {name}</h2>
      <p className="mt-1 text-soft">
        Try loading this page again. Your search and filters will stay in place.
      </p>
      <PrimaryButton
        type="button"
        className="mt-4"
        disabled={pending}
        onClick={() => startTransition(() => retry())}
      >
        {pending ? "Retrying…" : "Try again"}
      </PrimaryButton>
    </div>
  );
});
