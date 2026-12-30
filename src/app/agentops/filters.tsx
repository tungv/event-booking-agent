"use client";

import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxLabel,
  ComboboxList,
  ComboboxTrigger,
} from "@ui-sdk/react/combobox";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { useRouter } from "next/navigation";
import type { AgentName } from "@/db/schema";
import { agentLabel } from "@/lib/trace-text";
import { AgentIcon } from "./agent-icon";

type Option = {
  value: string;
  label: string;
  keywords: string[];
  detail?: string;
};
export function Picker({
  label,
  value,
  items,
  change,
}: {
  label: string;
  value: string;
  items: Option[];
  change: (value: string) => void;
}) {
  return (
    <div className="grid min-w-0 gap-1 text-xs text-stage-soft">
      <Combobox
        items={items}
        value={value}
        itemToLabel={(v) => items.find((item) => item.value === v)?.label ?? v}
        autoHighlight
        onValueChange={(next) => {
          if (next !== null && next !== value) change(next);
        }}
      >
        <ComboboxLabel className="sr-only text-xs lg:not-sr-only">
          {label}
        </ComboboxLabel>
        <div className="min-w-0">
          <ComboboxInput
            onFocus={(e) => e.currentTarget.select()}
            placeholder={`Search ${label.toLowerCase()}`}
            className="h-8 truncate rounded-md border-stage-line bg-stage-raised pl-2 pr-6 text-xs text-white placeholder:text-stage-soft"
          />
          <ComboboxTrigger
            aria-label={`Show ${label.toLowerCase()} options`}
            className="h-8 w-6 -ml-6 text-stage-soft after:text-stage-soft"
          />
        </div>
        <ComboboxContent
          sideOffset={4}
          className="z-50 w-72 max-w-[90vw] text-ink"
        >
          <ComboboxEmpty>No matches</ComboboxEmpty>
          <ComboboxList>
            {(state) =>
              (state.items as Option[]).map((item) => (
                <ComboboxItem
                  key={item.value}
                  value={item.value}
                  label={item.label}
                  className="flex gap-2 text-xs"
                >
                  <span className="min-w-0 break-words">{item.label}</span>
                  {item.detail && (
                    <span className="ml-auto shrink-0 text-soft">
                      {item.detail}
                    </span>
                  )}
                  <ComboboxItemIndicator aria-hidden="true" />
                </ComboboxItem>
              ))
            }
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}

export function ScopeFilters({
  base,
  store,
  stores,
  agent,
  agents,
}: {
  base: string;
  store?: string;
  stores: Option[];
  agent?: AgentName;
  agents: readonly AgentName[];
}) {
  const router = useRouter();
  function update(key: string, value?: string) {
    const url = new URL(base, location.origin);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    router.push(url.pathname + url.search);
  }
  return (
    <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 border-t border-stage-line pt-2 lg:grid-cols-1 lg:gap-3 lg:pt-4">
      <Picker
        label="Store"
        items={stores}
        value={store ?? "*"}
        change={(v) => update("store", v === "*" ? undefined : v)}
      />
      <fieldset className="flex min-h-8 items-center gap-2 text-xs text-white lg:grid lg:gap-1">
        <legend className="sr-only mb-1 text-stage-soft lg:not-sr-only">
          Assistants
        </legend>
        {agents.map((a) => (
          <label
            key={a}
            htmlFor={`ops-agent-${a}`}
            className="flex cursor-pointer items-center gap-1.5 py-1 has-disabled:cursor-default"
          >
            <Checkbox
              id={`ops-agent-${a}`}
              aria-label={agentLabel[a]}
              checked={!agent || agent === a}
              disabled={agent === a}
              className="rounded border-stage-soft bg-transparent data-checked:border-rose-300 data-checked:bg-rose-300 data-checked:text-stage data-disabled:opacity-80"
              onCheckedChange={(checked) =>
                update(
                  "agent",
                  checked ? undefined : agents.find((other) => other !== a),
                )
              }
            >
              <CheckboxIndicator aria-hidden="true" />
            </Checkbox>
            <AgentIcon agent={a} />
            <span className="lg:hidden">
              {a === "support" ? "Customer" : "Event"}
            </span>
            <span className="hidden lg:inline">{agentLabel[a]}</span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}
export function TimeRange({
  days,
  base,
  ranges,
}: {
  days: string;
  base: string;
  ranges: string[];
}) {
  const router = useRouter();
  return (
    <div className="flex items-center gap-2 text-xs text-stage-soft lg:grid">
      <span className="hidden lg:block">Time range</span>
      <RadioGroup
        aria-label="Time range"
        value={days}
        onValueChange={(value) => {
          if (value) router.push(`${base}&days=${value}`);
        }}
        className="flex flex-1 flex-row gap-0 rounded-md bg-black/20 p-0.5"
      >
        {ranges.map((value) => (
          <Radio
            key={value}
            value={value}
            aria-label={value === "1" ? "Last 24 hours" : `Last ${value} days`}
            className="h-7 w-auto min-w-8 flex-1 rounded border-0 bg-transparent px-1 text-stage-soft hover:bg-stage-raised data-checked:bg-white/20 data-checked:text-white"
          >
            {value === "1" ? "24h" : `${value}d`}
          </Radio>
        ))}
      </RadioGroup>
    </div>
  );
}
