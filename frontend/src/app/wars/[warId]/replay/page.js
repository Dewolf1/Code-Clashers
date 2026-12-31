import WarReplay from "@/components/WarReplay";

export default async function WarReplayPage({ params, searchParams }) {
  const { warId } = await params;
  const { event, from, base } = await searchParams;
  const eventId = typeof event === "string" ? event : null;
  const baseId = typeof base === "string" && base ? base : null;
  return <WarReplay key={JSON.stringify([warId,eventId,baseId])} baseId={baseId} warId={warId} eventId={eventId} fromReview={from === "review"} />;
}
