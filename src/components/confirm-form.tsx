"use client";
import { GridListAction } from "@tungv/ui-sdk-grid-list";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog";
import { toast } from "@ui-sdk/react/toast";
import { type ReactNode, useActionState, useState } from "react";
import { buttonStyles } from "@/components/button";
import { idle } from "@/lib/form-state";
import { type FormAction, FormContext, FormError, SubmitButton } from "./form";

/** Asks before running a server action. The dialog holds a native form. */
export function ConfirmForm({
  action,
  trigger,
  renderTrigger,
  title,
  description,
  confirm,
  dismiss = "Keep it",
  hidden = {},
  grid = false,
  small = false,
  children,
}: {
  action: FormAction;
  trigger: string;
  renderTrigger?: (openDialog: () => void, trigger: ReactNode) => ReactNode;
  title: string;
  description: string;
  confirm: string;
  dismiss?: string;
  hidden?: Record<string, string>;
  grid?: boolean;
  small?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction] = useActionState<typeof idle, FormData>(
    async (previous, form) => {
      const next = await action(previous, form);
      if (next.status === "success") {
        setOpen(false);
        toast.success(next.message);
      }
      return next;
    },
    idle,
  );

  const triggerButton = (
    <AlertDialogTrigger
      className={buttonStyles({
        variant: grid ? "default" : "danger",
        small,
        className: grid
          ? "border-transparent px-1 text-soft hover:underline"
          : undefined,
      })}
    >
      {trigger}
    </AlertDialogTrigger>
  );
  const button = grid ? (
    <GridListAction render={triggerButton} />
  ) : (
    triggerButton
  );
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      {renderTrigger ? renderTrigger(() => setOpen(true), button) : button}
      <AlertDialogBackdrop />
      <AlertDialogContent
        container={
          renderTrigger && typeof document !== "undefined"
            ? document.body
            : undefined
        }
        className="w-[min(28rem,calc(100vw-2rem))] p-6"
      >
        <AlertDialogTitle className="font-display text-xl font-semibold">
          {title}
        </AlertDialogTitle>
        <AlertDialogDescription className="text-[0.9375rem] text-soft">
          {description}
        </AlertDialogDescription>
        <FormContext value={state}>
          <form action={formAction} className="grid gap-4">
            {Object.entries(hidden).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            {children}
            <FormError />
            <div className="flex flex-wrap justify-end gap-2">
              <AlertDialogClose className={buttonStyles()}>
                {dismiss}
              </AlertDialogClose>
              <SubmitButton>{confirm}</SubmitButton>
            </div>
          </form>
        </FormContext>
      </AlertDialogContent>
    </AlertDialog>
  );
}
