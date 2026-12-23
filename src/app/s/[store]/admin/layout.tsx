import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminNav } from "@/components/admin-nav";

type Props = LayoutProps<"/s/[store]/admin">;

export const metadata: Metadata = {
  title: "Back office",
  robots: { index: false },
};

export default function AdminLayout({ children, params }: Props) {
  return (
    <>
      <Suspense fallback={<div className="mb-8 h-10" />}>
        {params.then(({ store }) => (
          <AdminNav base={`/s/${store}/admin`} />
        ))}
      </Suspense>
      {children}
    </>
  );
}
