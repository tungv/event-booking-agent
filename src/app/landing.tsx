import type { ReactNode } from "react";

export function Landing({ children }: { children: ReactNode }) {
  return (
    <div
      id="top"
      data-landing=""
      className="min-h-screen bg-paper text-ink [--color-paper:#fcf9f3] [--color-ink:#34241f] [--color-soft:#69564c] [--color-line:#e9ded2] [--color-curtain:#983728] [--bar:112px] scrolling:min-[761px]:[--bar:56px]"
    >
      {children}
    </div>
  );
}
