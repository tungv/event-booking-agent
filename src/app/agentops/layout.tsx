import { opsFont } from "@/app/agentops/font";
export const metadata = {
  title: "AgentOps",
  robots: { index: false, follow: false },
};
export default function Layout({ children }: LayoutProps<"/agentops">) {
  return (
    <main
      className={`${opsFont.variable} h-dvh overflow-hidden font-sans text-sm [--font-display:var(--font-ops)] [--font-sans:var(--font-ops)] [--ui-font-sans:var(--font-ops)]`}
    >
      {children}
    </main>
  );
}
