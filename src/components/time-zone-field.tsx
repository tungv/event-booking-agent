"use client";

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@ui-sdk/react/combobox";
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field";
import { Tooltip, TooltipContent } from "@ui-sdk/react/tooltip";
import { type MouseEvent, use, useState, useSyncExternalStore } from "react";
import { offsetName } from "@/lib/time";
import { localZone, pathOf, size, zoneNear, zones } from "@/lib/time-zone-map";
import { FormContext } from "./form";

const cityOf = (zone: string) =>
  zone.slice(zone.lastIndexOf("/") + 1).replaceAll("_", " ");

const items = zones
  .map((zone) => ({ value: zone, label: cityOf(zone), keywords: [zone] }))
  .sort((a, b) => a.label.localeCompare(b.label));

// A page doesn't notice when its machine changes time zones.
const never = () => () => {};

/**
 * Pick a time zone by its city, or on a map where every dot belongs to one. It
 * starts with the browser's own.
 *
 * The combobox holds the value, and the map is a second way to set it. That's
 * why the map is hidden from screen readers and can't be focused.
 */
export function TimeZoneField({
  name,
  label,
}: {
  name: string;
  label: string;
}) {
  const error = use(FormContext).fieldErrors[name];
  // The server can't know where the browser is, so it renders an empty field.
  const local = useSyncExternalStore(never, localZone, () => null);
  const [picked, setPicked] = useState<string | null>(null);
  const zone = picked ?? local;

  return (
    <Field name={name} invalid={error ? true : undefined}>
      <FieldLabel className="text-sm font-medium">{label}</FieldLabel>
      <div className="rounded-lg border border-edge bg-card has-aria-invalid:border-(--ui-destructive) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-curtain">
        <ZoneMap selected={zone} onSelect={setPicked} />
        <div className="flex items-center border-t border-line">
          <Combobox
            items={items}
            itemToLabel={cityOf}
            value={zone}
            onValueChange={setPicked}
            autoHighlight
            required
          >
            <ComboboxInput
              placeholder="Search for a city"
              // Typing replaces the city that's already there.
              onFocus={(event) => event.currentTarget.select()}
              className="h-auto min-w-0 flex-1 border-0 bg-transparent px-3 py-2 text-[0.9375rem] leading-normal shadow-none outline-none"
            />
            <ComboboxContent sideOffset={6}>
              <ComboboxEmpty>
                No such city. Try a bigger one nearby.
              </ComboboxEmpty>
              <ComboboxList>
                {(state) =>
                  (state.items as typeof items).map((item) => (
                    <ComboboxItem
                      key={item.value}
                      value={item.value}
                      label={item.label}
                    >
                      {item.label}
                      <span className="ml-auto text-xs text-soft">
                        {item.value.split("/")[0]}
                      </span>
                    </ComboboxItem>
                  ))
                }
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
          <span className="px-3 text-sm text-soft">
            {zone && offsetName(zone)}
          </span>
        </div>
      </div>
      <FieldDescription
        className={`text-[0.8125rem] ${error ? "font-medium text-(--ui-destructive)" : "text-soft"}`}
      >
        {error ?? "Pick a place on the map, or search for a city."}
      </FieldDescription>
    </Field>
  );
}

const land = pathOf();

function zoneAt({
  clientX,
  clientY,
  currentTarget,
}: MouseEvent<SVGSVGElement>) {
  const { x, y } = new DOMPoint(clientX, clientY).matrixTransform(
    currentTarget.getScreenCTM()?.inverse(),
  );
  return zoneNear(x, y);
}

function ZoneMap({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (zone: string) => void;
}) {
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  const [pointed, setPointed] = useState<string>();

  return (
    <>
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${size.width} ${size.height}`}
        className="w-full cursor-pointer p-3"
        fill="none"
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeDasharray="0 2"
        onClick={(event) => {
          const zone = zoneAt(event);
          if (zone) onSelect(zone);
        }}
        onPointerMove={(event) => {
          // A finger can't hover.
          if (event.pointerType === "touch") return;
          setPointer({ x: event.clientX, y: event.clientY });
          setPointed(zoneAt(event));
        }}
        onPointerLeave={() => setPointed(undefined)}
      >
        {/* Only the map takes clicks. One on a dot is lost if the dot changes. */}
        <g pointerEvents="none">
          <path d={land} className="stroke-edge/55" />
          {selected && (
            <path
              d={pathOf(selected)}
              className="stroke-curtain"
              strokeWidth={2.4}
            />
          )}
          {pointed && pointed !== selected && (
            <path d={pathOf(pointed)} className="stroke-ink" strokeWidth={2} />
          )}
        </g>
      </svg>
      <Tooltip
        open={pointed !== undefined}
        onOpenChange={(open) => {
          if (!open) setPointed(undefined);
        }}
      >
        <TooltipContent
          anchor={pointer}
          sideOffset={12}
          className="pointer-events-none"
        >
          {pointed && `${cityOf(pointed)}, ${offsetName(pointed)}`}
        </TooltipContent>
      </Tooltip>
    </>
  );
}
