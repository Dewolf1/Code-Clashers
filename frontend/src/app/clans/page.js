import { Suspense } from "react";
import ClanLobby from "@/components/ClanLobby";

export default function ClansPage() {
  return (
    <Suspense fallback={<main className="arena-container lobby-page" role="status">Loading clan lobby…</main>}>
      <ClanLobby />
    </Suspense>
  );
}
