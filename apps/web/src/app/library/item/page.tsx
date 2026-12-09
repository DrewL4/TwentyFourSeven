import { Suspense } from "react";
import { LibraryItemClient } from "@/components/library/LibraryItemClient";

/** /library/item?type=show|movie&id=... (static export: one page, the id rides in the query). */
export default function LibraryItemPage() {
  return (
    <Suspense fallback={<div className="container mx-auto px-4 py-8 text-muted-foreground">Loading…</div>}>
      <LibraryItemClient />
    </Suspense>
  );
}
