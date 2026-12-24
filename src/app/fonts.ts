import { Bricolage_Grotesque, Geist } from "next/font/google";

// On its own, so that design mode can load the same fonts without a network.

const body = Geist({
  subsets: ["latin", "latin-ext", "vietnamese"],
  variable: "--font-body",
});
const heading = Bricolage_Grotesque({
  subsets: ["latin", "vietnamese"],
  variable: "--font-heading",
});

/** Classes that define the CSS variables src/app/globals.css reads. */
export const fontVariables = `${body.variable} ${heading.variable}`;
