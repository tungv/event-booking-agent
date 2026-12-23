import type { Metadata } from "next";
import { Suspense } from "react";
import {
  ActionForm,
  SelectField,
  SubmitButton,
  TextField,
} from "@/components/form";
import { SiteHeader } from "@/components/site-header";
import { Lines } from "@/components/skeleton";
import { requireUser } from "@/lib/session";
import { currencies } from "@/lib/validation";
import { createStoreAction } from "./actions";

export const metadata: Metadata = { title: "Open a store" };

const timeZones = Intl.supportedValuesOf("timeZone");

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
        <div className="panel mt-8 p-6">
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
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          name="timezone"
          label="Time zone"
          list="time-zones"
          placeholder="Asia/Ho_Chi_Minh"
          required
        />
        <SelectField name="currency" label="Currency" defaultValue="AUD">
          {currencies.map((currency) => (
            <option key={currency}>{currency}</option>
          ))}
        </SelectField>
      </div>
      <datalist id="time-zones">
        {timeZones.map((zone) => (
          <option key={zone} value={zone} />
        ))}
      </datalist>
      <SubmitButton pending="Opening…">Open store</SubmitButton>
    </ActionForm>
  );
}
