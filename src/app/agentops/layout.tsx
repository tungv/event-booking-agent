import Link from "next/link";
import { twMerge } from "tailwind-merge";
import { linkStyles } from "@/components/styles";
export const metadata = {
  title: "AgentOps",
  robots: { index: false, follow: false },
};
export default function Layout({ children }: LayoutProps<"/agentops">) {
  return (
    <main className="mx-auto max-w-6xl px-5 py-10">
      <header className="mb-8 flex items-center justify-between border-b border-line pb-4">
        <Link href="/agentops" className="font-display text-xl font-bold">
          Doorlist · Platform operations
        </Link>
        <Link href="/" className={twMerge(linkStyles, "text-sm")}>
          Stores
        </Link>
      </header>
      {children}
    </main>
  );
}
