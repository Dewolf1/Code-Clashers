import { Suspense } from "react";
import PracticeArena from "@/components/PracticeArena";

export default function ProblemsPage() {
  return <Suspense fallback={<p className="arena-container py-12 battle-muted" role="status">Loading Practice Arena…</p>}>
    <PracticeArena />
  </Suspense>;
}
