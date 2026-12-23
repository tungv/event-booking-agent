import type { Metadata } from "next";
import { Notice } from "@/components/notice";
import { SiteHeader } from "@/components/site-header";

export const metadata: Metadata = {
  title: "No access",
  robots: { index: false },
};

export default function NoAccessPage() {
  return (
    <>
      <SiteHeader />
      <main>
        <Notice title="This back office belongs to someone else">
          Your account doesn’t have a staff role in this store. If it should,
          ask the store’s owner to change your role under Accounts.
        </Notice>
      </main>
    </>
  );
}
