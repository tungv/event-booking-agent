import { Notice } from "@/components/notice";
import { SiteHeader } from "@/components/site-header";

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main>
        <Notice title="There’s nothing here">
          The page may have moved, or the address may be mistyped.
        </Notice>
      </main>
    </>
  );
}
