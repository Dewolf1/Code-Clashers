import ReplayRematch from "@/components/ReplayRematch";

export default async function RematchPage({ params, searchParams }) {
  const { warId } = await params;
  const { event, from, assignment, clan } = await searchParams;
  const eventId = typeof event === "string" ? event : "";
  return <ReplayRematch key={JSON.stringify([warId,eventId,assignment,clan])} warId={warId} eventId={eventId} assignment={typeof assignment === "string" ? assignment : null} clan={typeof clan === "string" ? clan : null} broadcast={from === "broadcast"} />;
}
