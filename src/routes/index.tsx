import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Landmark, ShieldCheck, Wallet } from "lucide-react";
import { AskTripWeaveButton } from "@/components/ask-sheet";
import { Shell } from "@/components/shell";
import { PackageCard } from "@/components/package-card";
import { Button } from "@/components/ui/button";
import { LearnMore, Stagger } from "@/components/motion";
import { KonarkCarousel, RathCarousel } from "@/components/rath-carousel";
import { nextRathWindow } from "@/lib/inventory";
import { catalogStayCount, compareStayRank, countWords, DEFAULT_BRIEF, listPackages } from "@/lib/packages";
import { pageHead } from "@/lib/page-title";

const COVER_SDR = ["/cover/shore.mp4", "/cover/coast.mp4", "/cover/waves.mp4"] as const;
const COVER_HDR = ["/cover/shore-hdr.mp4", "/cover/coast-hdr.mp4", "/cover/waves-hdr.mp4"] as const;
const COVER_FADE_MS = 1100;

function coverClips() {
  const screen = window.matchMedia("(dynamic-range: high)").matches;
  const hevc = document.createElement("video").canPlayType('video/mp4; codecs="hvc1.2.4.L153.B0"');
  return screen && hevc !== "" ? COVER_HDR : COVER_SDR;
}

export const Route = createFileRoute("/")({ component: Home, head: () => pageHead("Puri hotels") });

function Cover() {
  const [showStill, setShowStill] = useState(true);
  const [front, setFront] = useState<0 | 1>(0);
  const first = useRef<HTMLVideoElement>(null);
  const second = useRef<HTMLVideoElement>(null);
  const indexRef = useRef(0);
  const frontRef = useRef<0 | 1>(0);

  useEffect(() => {
    const lead = first.current;
    const follow = second.current;
    if (!lead || !follow) return;
    const clips = coverClips();
    lead.src = clips[0];
    follow.src = clips[1];
    lead.load();
    follow.load();
    const id = window.setTimeout(() => {
      const begin = () => setShowStill(false);
      lead.addEventListener("playing", begin, { once: true });
      void lead.play().catch(begin);
    }, 4200);
    return () => window.clearTimeout(id);
  }, []);

  const handoff = (which: 0 | 1) => {
    if (which !== frontRef.current) return;
    const clips = coverClips();
    const nextIndex = (indexRef.current + 1) % clips.length;
    const incoming = (which === 0 ? second : first).current;
    const outgoing = (which === 0 ? first : second).current;
    if (!incoming) return;
    const reveal = () => {
      indexRef.current = nextIndex;
      frontRef.current = which === 0 ? 1 : 0;
      setFront(frontRef.current);
      window.setTimeout(() => {
        if (!outgoing) return;
        outgoing.pause();
        outgoing.src = clips[(nextIndex + 1) % clips.length];
        outgoing.load();
      }, COVER_FADE_MS);
    };
    incoming.currentTime = 0;
    void incoming.play().then(reveal).catch(reveal);
  };

  const clipClass = (slot: 0 | 1) =>
    `absolute inset-0 z-0 h-full w-full object-cover transition-opacity duration-[1100ms] ease-in-out ${
      !showStill && front === slot ? "opacity-100" : "opacity-0"
    }`;

  return (
    <>
      <img
        src="/cover/puri.jpg"
        alt="Puri beach"
        className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-[1100ms] ease-in-out ${
          showStill ? "opacity-100" : "opacity-0"
        }`}
      />
      <video
        ref={first}
        muted
        playsInline
        preload="auto"
        className={clipClass(0)}
        onEnded={() => handoff(0)}
      />
      <video
        ref={second}
        muted
        playsInline
        preload="auto"
        className={clipClass(1)}
        onEnded={() => handoff(1)}
      />
    </>
  );
}

function Home() {
  const listed = listPackages();
  const catalogOrder = new Map(listed.map((pkg, index) => [pkg.id, index]));
  const featured = [...listed].sort((a, b) => compareStayRank(a, b, catalogOrder)).slice(0, 3);
  const rathYear = nextRathWindow().start.slice(0, 4);

  return (
    <Shell>
      <section className="relative isolate min-h-[32rem] overflow-hidden">
        <Cover />
        <div className="absolute inset-0 z-10 bg-fg/55" />
        <div className="relative z-20 mx-auto flex min-h-[32rem] max-w-6xl flex-col justify-end px-4 py-16">
          <Stagger>
            <p className="eyebrow text-primary-fg/80">Puri and nearby. {countWords(catalogStayCount())} stays.</p>
            <h1 className="mt-3 max-w-xl font-display text-4xl text-primary-fg md:text-5xl">
              We return three. You book one.
            </h1>
            <p className="mt-4 max-w-md text-base text-primary-fg/80">
              Tell us the dates, how you are arriving, and what the trip is for. A night, or a week.
            </p>
          </Stagger>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Button asChild size="lg">
              <Link to="/plan">
                Find my hotel
                <ArrowRight className="size-4" />
              </Link>
            </Button>
            <Link to="/group/new" className="text-sm font-medium text-primary-fg">
              Plan for the family
            </Link>
            <AskTripWeaveButton />
            <LearnMore
              className="text-sm font-medium text-primary-fg"
              onClick={() =>
                document.getElementById("how")?.scrollIntoView({ behavior: "smooth" })
              }
            >
              See how it works
            </LearnMore>
          </div>
        </div>
      </section>

      <RathCarousel
        corner={
          <Link
            to="/rath-yatra"
            className="absolute bottom-4 right-4 z-10 max-w-[15rem] rounded-2xl bg-black/70 px-4 py-3 text-right text-white shadow-lg backdrop-blur-sm"
          >
            <span className="block text-xs leading-snug text-white/85">
              Rath Yatra {rathYear} has its own dates and sold-out rules.
            </span>
            <span className="mt-2 inline-flex rounded-full bg-white px-3 py-1 text-xs font-medium text-fg">
              Rath Yatra rooms
            </span>
          </Link>
        }
      />
      <KonarkCarousel />

      <section className="mx-auto grid max-w-6xl gap-4 px-4 py-10 md:grid-cols-3">
        {[
          {
            icon: ShieldCheck,
            title: "Trust Score",
            body: "Property completeness + curated YouTube stay reviews — not a star average.",
          },
          {
            icon: Wallet,
            title: "All-in rupees",
            body: "From a nightly room rate that sleeps a set number of people. Taxes are included when you pay. Guest count does not multiply the room.",
          },
          {
            icon: Landmark,
            title: "Three, not two hundred",
            body: "A short list ranked to your brief. Temple, beach, or slow.",
          },
        ].map((item) => (
          <article key={item.title} className="rounded-xl border border-border bg-elevated p-5">
            <item.icon className="size-5 text-primary" strokeWidth={1.75} />
            <h2 className="mt-3 font-display text-xl">{item.title}</h2>
            <p className="mt-2 text-sm text-muted">{item.body}</p>
          </article>
        ))}
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-6">
        <div className="flex items-end justify-between gap-4">
          <Stagger>
            <p className="eyebrow">Top-rated</p>
            <h2 className="mt-2 font-display text-3xl">Puri hotels we stand behind</h2>
          </Stagger>
          <LearnMore to="/plan" className="hidden text-sm font-medium text-primary md:inline-flex">
            Match me
          </LearnMore>
        </div>
        <div className="mt-8 grid gap-5 md:grid-cols-3">
          {featured.map((pkg) => (
            <PackageCard key={pkg.id} pkg={pkg} nights={DEFAULT_BRIEF.nights} />
          ))}
        </div>
      </section>

      <section id="how" className="mx-auto max-w-6xl px-4 py-12">
        <Stagger>
          <p className="eyebrow">How it works</p>
          <h2 className="mt-2 font-display text-3xl">Brief, three stays, pay.</h2>
        </Stagger>
        <ol className="mt-8 grid gap-5 md:grid-cols-3">
          {[
            { n: "01", t: "Share a brief", d: "Vibe, budget, who you travel with, nights — including one-night temple trips." },
            {
              n: "02",
              t: "Pick from three",
              d: "Ranked by fit. Read the YouTube reviewer consensus, then swap extras — the rupee total updates live.",
            },
            { n: "03", t: "Pay and confirm", d: "Sign in, pay with Razorpay, get a confirmation code." },
          ].map((step) => (
            <li key={step.n} className="rounded-xl border border-border bg-surface p-5">
              <p className="font-display text-2xl text-primary">{step.n}</p>
              <h3 className="mt-2 font-display text-xl">{step.t}</h3>
              <p className="mt-2 text-sm text-muted">{step.d}</p>
            </li>
          ))}
        </ol>
        <LearnMore to="/plan" className="mt-8 text-sm font-medium text-primary">
          Start a brief
        </LearnMore>
      </section>
    </Shell>
  );
}
