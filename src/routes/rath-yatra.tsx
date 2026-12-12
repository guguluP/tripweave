import { createFileRoute, Link } from "@tanstack/react-router";
import { AskTripWeaveButton } from "@/components/ask-sheet";
import { Shell } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { RathCarousel } from "@/components/rath-carousel";
import { nextRathStay } from "@/lib/group/parse-brief";
import { nextRathWindow } from "@/lib/inventory";
import { pageHead } from "@/lib/page-title";

export const Route = createFileRoute("/rath-yatra")({
  component: RathYatraPage,
  head: () => pageHead("Rath Yatra"),
});

function RathYatraPage() {
  const span = nextRathWindow();
  const stay = nextRathStay();
  const year = span.start.slice(0, 4);
  return (
    <Shell>
      <div className="mx-auto max-w-3xl px-4 py-10">
        <p className="eyebrow">Puri · {year}</p>
        <h1 className="mt-2 font-display text-4xl">Rath Yatra rooms</h1>
        <p className="mt-3 text-muted">
          Festival nights in this catalog run {span.start} through {span.end}. The room rate uses the festival
          multiplier. A night is sold out only when the hotel desk has set keys for that date, or when
          those keys are already held.
        </p>
        <p className="mt-3 text-sm text-muted">
          If the desk has not published a count, TripWeave will not pretend the chariot week is reserved.
          Checkout fails closed until the shared hold is recorded.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild>
            <Link to="/plan" search={{ checkIn: stay.checkIn }}>
              Plan those dates
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/matches" search={{ checkIn: stay.checkIn }}>
              See the three stays
            </Link>
          </Button>
          <AskTripWeaveButton />
          <Button asChild variant="outline">
            <Link to="/group/new">Plan for the family</Link>
          </Button>
        </div>
      </div>
      <RathCarousel />
    </Shell>
  );
}
