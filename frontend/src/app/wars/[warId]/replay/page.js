import WarReplay from "@/components/WarReplay";

export default async function WarReplayPage({ params, searchParams }) {
  const { warId } = await params;
  const { event, from } = await searchParams;
  const eventId = typeof event === "string" ? event : null;
  return <WarReplay key={`${warId}:${eventId || ""}`} warId={warId} eventId={eventId} fromReview={from === "review"} />;
}
