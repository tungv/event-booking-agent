import type { ComponentProps } from "react";
import { twMerge } from "tailwind-merge";

const variants = {
  default: "border-edge bg-card text-ink hover:bg-paper",
  primary: "border-curtain bg-curtain text-white hover:bg-curtain-deep",
  danger: "border-curtain bg-card text-curtain hover:bg-curtain-wash",
};

type Options = {
  variant?: keyof typeof variants;
  small?: boolean;
  className?: string;
};

/** Also used by links and SDK controls that supply their own element. */
export function buttonStyles({
  variant = "default",
  small,
  className,
}: Options = {}) {
  return twMerge(
    "inline-flex items-center justify-center gap-2 rounded-lg border font-[550] whitespace-nowrap disabled:opacity-55 aria-disabled:opacity-55",
    small ? "h-8 px-3 text-[0.8125rem]" : "h-10 px-4 text-sm",
    variants[variant],
    className,
  );
}

type ButtonProps = ComponentProps<"button"> & Options;

export function Button({ variant, small, className, ...props }: ButtonProps) {
  return (
    <button
      {...props}
      className={buttonStyles({ variant, small, className })}
    />
  );
}

export function PrimaryButton(props: Omit<ButtonProps, "variant">) {
  return <Button {...props} variant="primary" />;
}
