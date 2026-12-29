import ReplayRematch from "@/components/ReplayRematch";

export default async function RematchPage({ params, searchParams }) {
  const { warId } = await params;
  const { event, from } = await searchParams;
  const eventId = typeof event === "string" ? event : "";
  return <ReplayRematch key={JSON.stringify([warId,eventId])} warId={warId} eventId={eventId} broadcast={from === "broadcast"} />;
}
