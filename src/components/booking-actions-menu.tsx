"use client";

import { MoreVerticalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { GridListAction } from "@tungv/ui-sdk-grid-list";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { type ComponentProps, useRef } from "react";
import { useFormStatus } from "react-dom";
import { buttonStyles } from "./button";
import { ConfirmForm } from "./confirm-form";

export function BookingActionsMenu({
  approvePayment = false,
  hasPrimary,
  ...props
}: ComponentProps<typeof ConfirmForm> & {
  approvePayment?: boolean;
  hasPrimary: boolean;
}) {
  const payment = useRef<HTMLButtonElement>(null);
  const { pending } = useFormStatus();
  // Reserve space for statuses and the primary button in the card footer.
  const [inline, menu] = approvePayment
    ? ["@min-[32rem]/footer:flex", "@min-[32rem]/footer:hidden"]
    : hasPrimary
      ? ["@min-[27rem]/footer:flex", "@min-[27rem]/footer:hidden"]
      : ["@min-[16rem]/footer:flex", "@min-[16rem]/footer:hidden"];
  return (
    <ConfirmForm
      {...props}
      renderTrigger={(openDialog, trigger) => (
        <>
          <div
            className={`col-start-2 row-start-1 ml-1 hidden items-center gap-1 ${inline}`}
          >
            {trigger}
            {approvePayment && (
              <GridListAction
                render={
                  <button
                    ref={payment}
                    type="submit"
                    name="intent"
                    value="mark-paid"
                    disabled={pending}
                    className={buttonStyles({
                      small: true,
                      className:
                        "border-transparent px-1 text-soft hover:underline",
                    })}
                  >
                    Approve payment
                  </button>
                }
              />
            )}
          </div>
          <div className={`col-start-4 row-start-1 ml-1 ${menu}`}>
            <Menu>
              <GridListAction
                render={
                  <MenuTrigger
                    className={buttonStyles({
                      small: true,
                      className: "w-8 border-transparent px-0 text-soft",
                    })}
                    disabled={pending}
                    aria-label="More booking actions"
                  >
                    <HugeiconsIcon
                      icon={MoreVerticalIcon}
                      size={20}
                      aria-hidden="true"
                    />
                  </MenuTrigger>
                }
              />
              <MenuContent align="end" sideOffset={4}>
                {approvePayment && (
                  <MenuItem
                    value="mark-paid"
                    onSelect={() => payment.current?.click()}
                  >
                    Approve payment
                  </MenuItem>
                )}
                <MenuItem value="decline" onSelect={openDialog}>
                  {props.trigger}
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        </>
      )}
    />
  );
}
