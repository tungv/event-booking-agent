import type { Metadata } from "next";
import { Suspense } from "react";
import { twMerge } from "tailwind-merge";
import {
  ActionForm,
  SelectField,
  SubmitButton,
  TextField,
} from "@/components/form";
import { SiteHeader } from "@/components/site-header";
import { Lines } from "@/components/skeleton";
import { panelStyles } from "@/components/styles";
import { TimeZoneField } from "@/components/time-zone-field";
import { requireUser } from "@/lib/session";
import { currencies } from "@/lib/validation";
import { createStoreAction } from "./actions";

export const metadata: Metadata = { title: "Open a store" };

export default function NewStorePage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-xl px-4 py-12 sm:px-6">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          Open a store
        </h1>
        <p className="mt-2 text-soft">
          You’ll be its owner. Events, bookings and accounts stay separate from
          every other store’s.
        </p>
        <div className={twMerge(panelStyles, "mt-8 p-6")}>
          <Suspense fallback={<Lines count={6} />}>
            <NewStoreForm />
          </Suspense>
        </div>
      </main>
    </>
  );
}

async function NewStoreForm() {
  await requireUser("/new");
  return (
    <ActionForm action={createStoreAction} className="grid gap-5">
      <TextField name="name" label="Name" required maxLength={60} />
      <TextField
        name="slug"
        label="Web address"
        hint="Letters, numbers and dashes. Your store will be at /s/your-address."
        required
        maxLength={60}
        autoCapitalize="none"
        spellCheck={false}
      />
      <TextField
        name="tagline"
        label="Tagline"
        hint="One line about what you put on."
        maxLength={140}
      />
      <TimeZoneField name="timezone" label="Time zone" />
      <SelectField name="currency" label="Currency" defaultValue="AUD">
        {currencies.map((currency) => (
          <option key={currency}>{currency}</option>
        ))}
      </SelectField>
      <SubmitButton pending="Opening…">Open store</SubmitButton>
    </ActionForm>
  );
}
