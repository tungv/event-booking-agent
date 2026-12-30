export const metadata = {
  title: "AgentOps",
  robots: { index: false, follow: false },
};
export default function Layout({ children }: LayoutProps<"/agentops">) {
  return <main className="h-dvh overflow-hidden text-sm">{children}</main>;
}
