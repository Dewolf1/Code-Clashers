import { Suspense } from "react";
import WarArchive from "@/components/WarArchive";

export default function WarHistoryPage() {
  return <Suspense fallback={<p className="arena-container battle-muted py-12" role="status">Loading war archive…</p>}>
    <WarArchive />
  </Suspense>;
}
