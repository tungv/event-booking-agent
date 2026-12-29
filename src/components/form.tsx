"use client";
import { GridListAction } from "@tungv/ui-sdk-grid-list";
import { toast } from "@ui-sdk/react/toast";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  use,
  useActionState,
  useEffect,
  useId,
} from "react";
import { useFormStatus } from "react-dom";
import { buttonStyles } from "@/components/button";
import { Select } from "@/components/select";
import { fieldStyles } from "@/components/styles";
import { type ActionState, idle } from "@/lib/form-state";

export type FormAction = (
  state: ActionState,
  form: FormData,
) => Promise<ActionState>;

export const FormContext = createContext<ActionState>(idle);

/**
 * A native form around a server action. The action is passed to React as is, so
 * the form also submits before, or without, JavaScript.
 */
export function ActionForm({
  action,
  children,
  ...props
}: { action: FormAction; children: ReactNode } & Omit<
  ComponentProps<"form">,
  "action"
>) {
  const [state, formAction] = useActionState(action, idle);

  useEffect(() => {
    if (state.status === "success") toast.success(state.message);
  }, [state]);

  return (
    <FormContext value={state}>
      <form action={formAction} {...props}>
        {children}
        <FormError />
      </form>
    </FormContext>
  );
}

export function FormError() {
  const state = use(FormContext);
  return (
    <p
      role="alert"
      className="text-sm font-medium text-(--ui-destructive) empty:hidden"
    >
      {state.status === "error" ? state.message : null}
    </p>
  );
}

function useField(name: string, fallback: string | number | undefined) {
  const state = use(FormContext);
  const id = useId();
  const error = state.fieldErrors[name];
  const hintId = `${id}-hint`;
  return {
    error,
    hintId,
    control: {
      id,
      name,
      defaultValue: state.values[name]?.[0] ?? fallback,
      "aria-invalid": error ? true : undefined,
      "aria-describedby": hintId,
    },
  };
}

function Labelled({
  id,
  hintId,
  label,
  hint,
  error,
  className,
  children,
}: {
  id: string;
  hintId: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`grid content-start gap-1.5 ${className ?? ""}`}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      <p
        id={hintId}
        className={`text-[0.8125rem] empty:hidden ${error ? "font-medium text-(--ui-destructive)" : "text-soft"}`}
      >
        {error ?? hint}
      </p>
    </div>
  );
}

type FieldProps = {
  name: string;
  label: ReactNode;
  hint?: ReactNode;
  className?: string;
};

export function TextField({
  name,
  label,
  hint,
  className,
  defaultValue,
  ...props
}: FieldProps & Omit<ComponentProps<"input">, "name" | "className">) {
  const { control, ...field } = useField(name, defaultValue as string);
  return (
    <Labelled {...{ label, hint, className, ...field }} id={control.id}>
      <input className={fieldStyles} {...props} {...control} />
    </Labelled>
  );
}

export function TextArea({
  name,
  label,
  hint,
  className,
  defaultValue,
  ...props
}: FieldProps & Omit<ComponentProps<"textarea">, "name" | "className">) {
  const { control, ...field } = useField(name, defaultValue as string);
  return (
    <Labelled {...{ label, hint, className, ...field }} id={control.id}>
      <textarea className={fieldStyles} rows={3} {...props} {...control} />
    </Labelled>
  );
}

export function SelectField({
  name,
  label,
  hint,
  className,
  defaultValue,
  children,
  ...props
}: FieldProps & Omit<ComponentProps<"select">, "name" | "className">) {
  const { control, ...field } = useField(name, defaultValue as string);
  return (
    <Labelled {...{ label, hint, className, ...field }} id={control.id}>
      {/* A select only reads its default once, so remount it when that changes. */}
      <Select key={control.defaultValue} {...props} {...control}>
        {children}
      </Select>
    </Labelled>
  );
}

export function CheckField({
  grid = false,
  children,
  ...props
}: { grid?: boolean; name: string; children: ReactNode } & Pick<
  ComponentProps<"input">,
  "defaultChecked"
>) {
  const id = useId();
  const checkbox = (
    <input id={id} type="checkbox" className="accent-curtain" {...props} />
  );
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm">
      {grid ? <GridListAction render={checkbox} /> : checkbox}
      <span>{children}</span>
    </label>
  );
}

export function FieldNote({ name }: { name: string }) {
  const error = use(FormContext).fieldErrors[name];
  return (
    <p
      role="alert"
      className="text-[0.8125rem] font-medium text-(--ui-destructive) empty:hidden"
    >
      {error}
    </p>
  );
}

/** With `name` and `value`, tells the action which button was pressed. */
export function SubmitButton({
  grid = false,
  children,
  pending: pendingLabel = "Working…",
  className,
  variant = "primary",
  small,
  name,
  value,
}: {
  grid?: boolean;
  children: ReactNode;
  pending?: string;
  variant?: "primary" | "default";
  small?: boolean;
  className?: string;
  name?: string;
  value?: string;
}) {
  const { pending, data } = useFormStatus();
  const mine = pending && (!name || data?.get(name) === value);
  const button = (
    <button
      type="submit"
      className={buttonStyles({ variant, small, className })}
      disabled={pending}
      name={name}
      value={value}
    >
      {mine ? pendingLabel : children}
    </button>
  );
  return grid ? <GridListAction render={button} /> : button;
}
