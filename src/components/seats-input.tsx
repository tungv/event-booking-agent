"use client";

import { Field, FieldLabel } from "@ui-sdk/react/field";
import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement,
} from "@ui-sdk/react/number-input";
import { useState } from "react";
import { FieldNote } from "./form";

export function SeatsInput({
  defaultValue = 1,
  max = 20,
  readOnly = false,
}: {
  defaultValue?: number;
  max?: number;
  readOnly?: boolean;
}) {
  // Controlled, because React resets the form after an action, also one that was
  // refused. Then they'd try again with fewer seats than they asked for.
  const [seats, setSeats] = useState<number | null>(defaultValue);
  return (
    <div className="grid gap-1.5">
      <Field>
        <FieldLabel className="text-sm font-medium">Seats</FieldLabel>
        <NumberInput
          name="seats"
          value={seats}
          onValueChange={setSeats}
          min={1}
          max={max}
          readOnly={readOnly}
          required
        >
          <NumberInputGroup>
            <NumberInputDecrement aria-label="One seat fewer" />
            <NumberInputControl />
            <NumberInputIncrement aria-label="One seat more" />
          </NumberInputGroup>
        </NumberInput>
      </Field>
      <FieldNote name="seats" />
    </div>
  );
}
