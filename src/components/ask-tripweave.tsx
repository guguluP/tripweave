import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { emailArrivalChecklist } from "@/lib/server/arrival-mail";
import { requestHotelCar } from "@/lib/server/ask-actions";
import { SOURCES } from "@/lib/arrival-rules";
import { questionLongEnough } from "@/lib/ask-phrases";
import { IMD_PURI_URL } from "@/lib/ask-model";
import type { AskBlock } from "@/lib/ask-intents";
import { presentAnswer, type AskChip } from "@/lib/ask-present";
import { PuriWeatherPill } from "@/components/puri-weather";
import { MapplsMap } from "@/components/mappls-map";
import { unpackMap, type AskPoint } from "@/lib/visit-places";
import { getBearerToken } from "@/lib/auth/client";
import { guestLabel } from "@/lib/guest-labels";
import { getPackage, loadBrief, safeNextPath } from "@/lib/packages";
import { pickupQuoteFor } from "@/lib/travel-plan";
import { Button } from "@/components/ui/button";

type AskAction = "car" | "voucher" | "email" | "refund" | null;

type Turn = {
  question: string;
  answer: string;
  chips: AskChip[];
  tripweave: boolean;
  map: AskPoint[];
  needsSignIn?: boolean;
  source?: string | null;
  action?: AskAction;
  block?: AskBlock | null;
};

function askNextPath(): string | undefined {
  if (typeof window === "undefined") return undefined;
  return safeNextPath(`${window.location.pathname}${window.location.search}`) ?? undefined;
}

export function AskTripWeave({
  nationalities = [],
  oci,
  priorIndianVisa,
  arrivalAirport,
  checkIn,
  packageId,
  roomId,
  nights,
  arriveBy,
  confirmationCode,
  groupToken,
  includePickup = false,
  amountInr: _amountInr,
  status: _status,
  onRequestCar,
  embedded = false,
  swaps,
}: {
  nationalities?: string[];
  oci?: boolean[];
  priorIndianVisa?: boolean[];
  arrivalAirport?: string;
  checkIn?: string;
  packageId?: string;
  roomId?: string;
  nights?: number;
  arriveBy?: string;
  confirmationCode?: string;
  groupToken?: string;
  includePickup?: boolean;
  amountInr?: number;
  /** The booking's status. Only a stay that can be cancelled with a refund gets a refund quote. */
  status?: string;
  /** Before a booking exists, the page turns the car on in the travel draft. */
  onRequestCar?: () => void;
  embedded?: boolean;
  swaps?: Record<string, string>;
}) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [carOn, setCarOn] = useState(includePickup);
  const [carNote, setCarNote] = useState("");
  const [mailNote, setMailNote] = useState("");
  const [subjectId, setSubjectId] = useState<string | undefined>();
  const [placeIds, setPlaceIds] = useState<string[]>([]);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    field.current?.focus();
  }, []);

  useEffect(() => {
    setCarOn(includePickup);
  }, [includePickup]);

  useEffect(() => {
    const code = confirmationCode?.trim();
    if (!code) return;
    const headers: Record<string, string> = {};
    const token = getBearerToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    void fetch(`/api/ask?confirmationCode=${encodeURIComponent(code)}`, { headers, credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { turns?: { question: string; answer: string }[] } | null) => {
        const saved = body?.turns ?? [];
        if (saved.length === 0) return;
        const allowed = [...Object.values(SOURCES).map((source) => source.url), IMD_PURI_URL, "https://www.mappls.com/"];
        setTurns(
          saved.map((row) => {
            const unpacked = unpackMap(row.answer);
            const view = presentAnswer(unpacked.text, allowed);
            return {
              question: row.question,
              answer: view.prose || unpacked.text,
              chips: view.chips,
              tripweave: view.tripweave,
              map: unpacked.markers,
            };
          }),
        );
      })
      .catch(() => undefined);
  }, [confirmationCode]);

  const stay = packageId ? getPackage(packageId) : undefined;
  const carAvailable = arriveBy === "fly" && packageId ? pickupQuoteFor(packageId, "fly").available : false;
  const suggestions = [
    stay?.area === "chilika" ? "What is the lake day?" : stay?.area === "konark" ? "What is the outing from here?" : guestLabel("askSee"),
    guestLabel("askKonark"),
    confirmationCode ? guestLabel("askDesk") : "Which stay fits this trip?",
    guestLabel("askRefund"),
    ...(carAvailable ? [guestLabel("askCar")] : []),
  ].slice(0, 5);

  const ask = (next?: string) => {
    const text = (next ?? question).trim();
    if (!questionLongEnough(text) || busy) return;
    setBusy(true);
    setDraft("");
    const history = turns.slice(-4).map((row) => ({ question: row.question, answer: row.answer }));
    const stored = loadBrief();
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const token = getBearerToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    void fetch("/api/ask", {
      method: "POST",
      credentials: "same-origin",
      headers,
      body: JSON.stringify({
        question: text,
        nationalities: nationalities.filter((code) => /^[A-Z]{2}$/.test(code)).slice(0, 12),
        oci,
        priorIndianVisa,
        arrivalAirport,
        checkIn,
        packageId,
        roomId,
        nights,
        arriveBy: arriveBy === "fly" || arriveBy === "train" || arriveBy === "bus" || arriveBy === "road" ? arriveBy : undefined,
        confirmationCode,
        groupToken,
        history,
        subjectId,
        placeIds,
        swaps,
        brief: {
          vibe: stored.vibe,
          budget: stored.budget,
          style: stored.style,
          nights: stored.nights,
          flexible: stored.flexible,
          origin: stored.origin,
          originCity: stored.originCity,
          arriveBy: stored.arriveBy,
          adults: stored.adults,
          children: stored.children,
        },
      }),
    })
      .then(async (res) => {
        const type = res.headers.get("content-type") ?? "";
        if (res.status === 401 || type.includes("application/json")) {
          let reason: TurnReason = res.status === 401 ? "unauthorized" : "unavailable";
          try {
            const body = (await res.json()) as { reason?: TurnReason };
            if (body.reason) reason = body.reason;
          } catch {
            /* The status already chose the reason. */
          }
          pushTurn(text, answerFor(reason), [], false, [], reason === "unauthorized");
          return;
        }
        if (!res.body) {
          pushTurn(text, guestLabel("askFailed"), [], false, []);
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let live = "";
        while (true) {
          const step = await reader.read();
          if (step.done) break;
          buf += decoder.decode(step.value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            let event: {
              type?: string;
              text?: string;
              answer?: string;
              chips?: AskChip[];
              tripweave?: boolean;
              map?: AskPoint[];
              reason?: TurnReason;
              source?: string | null;
              action?: AskAction | null;
              block?: AskBlock | null;
              subjectId?: string | null;
              placeIds?: string[];
            };
            try {
              event = JSON.parse(line) as typeof event;
            } catch {
              continue;
            }
            if (event.type === "token" && event.text) {
              live += event.text;
              setDraft(live);
            } else if (event.type === "done") {
              if ("subjectId" in event) setSubjectId(event.subjectId || undefined);
              if (event.placeIds && event.placeIds.length > 0) setPlaceIds(event.placeIds);
              pushTurn(text, event.answer || live, event.chips ?? [], Boolean(event.tripweave), event.map ?? [], false, {
                source: event.source,
                action: event.action,
                block: event.block,
              });
              live = "";
            } else if (event.type === "error") {
              pushTurn(text, guestLabel("askFailed"), [], false, []);
            }
          }
        }
      })
      .catch(() => pushTurn(text, guestLabel("askFailed"), [], false, []))
      .finally(() => {
        setDraft("");
        setBusy(false);
        if (!next) setQuestion("");
      });
  };

  const pushTurn = (
    asked: string,
    answer: string,
    chips: AskChip[],
    tripweave: boolean,
    map: AskPoint[] = [],
    needsSignIn = false,
    extra?: { source?: string | null; action?: AskAction | null; block?: AskBlock | null },
  ) => {
    setTurns((prev) => [...prev, { question: asked, answer, chips, tripweave, map, needsSignIn, ...extra }].slice(-8));
  };

  const foreign = nationalities.some((code) => (code || "IN").toUpperCase() !== "IN");

  const emailChecklist = () => {
    setMailNote("");
    void emailArrivalChecklist({
      data: {
        nationalities: nationalities.filter((code) => /^[A-Z]{2}$/.test(code)).slice(0, 12),
        oci,
        priorIndianVisa,
        confirmationCode,
        arrivalAirport,
      },
    })
      .then((result) => {
        setMailNote(result.ok ? guestLabel("askEmailSent") : guestLabel("askFailed"));
      })
      .catch(() => setMailNote(guestLabel("askFailed")));
  };

  const requestCar = () => {
    if (onRequestCar && !confirmationCode) {
      onRequestCar();
      setCarOn(true);
      setCarNote(guestLabel("askCarDone"));
      return;
    }
    if (!confirmationCode) return;
    void requestHotelCar({ data: { confirmationCode } })
      .then((result) => {
        if (result.ok) {
          setCarOn(true);
          setCarNote(guestLabel("askCarDone"));
        } else setCarNote(result.message);
      })
      .catch(() => setCarNote(guestLabel("askFailed")));
  };

  return (
    <div className={embedded ? "" : "mt-4 rounded-lg border border-border bg-elevated px-4 py-3"}>
      <div className="mt-5 flex flex-wrap gap-2">
        {suggestions.map((text) => (
          <button
            key={text}
            type="button"
            className="rounded-full border border-border bg-surface px-3 py-1.5 text-left text-xs font-medium text-muted hover:text-fg disabled:opacity-50"
            disabled={busy}
            onClick={() => ask(text)}
          >
            {text}
          </button>
        ))}
      </div>
      <div aria-live="polite" className="mt-4 grid gap-3">
        {turns.map((turn, index) => (
          <div key={`${index}-${turn.question}`} className="grid gap-1.5">
            <p className="text-xs text-muted">{guestLabel("askYou")}</p>
            <p className="text-sm">{turn.question}</p>
            <div className="rounded-md bg-surface px-3 py-2">
              {turn.block?.kind === "weather" ? (
                <div className="mb-2">
                  <PuriWeatherPill day={turn.block.day} placement="inline" />
                </div>
              ) : null}
              {turn.needsSignIn ? (
                <p className="text-sm">
                  <Link to="/login" search={{ next: askNextPath() }} className="underline">
                    {turn.answer}
                  </Link>
                </p>
              ) : (
                <p className="text-sm">{turn.answer}</p>
              )}
              {turn.block?.kind === "includes" && turn.block.items.length > 0 ? (
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {turn.block.items.map((item) => (
                    <li key={item} className="rounded-full bg-elevated px-2 py-1 text-xs">{item}</li>
                  ))}
                </ul>
              ) : null}
              {turn.block?.kind === "days" ? (
                <ul className="mt-2 grid gap-1">
                  {turn.block.rows.map((row) => (
                    <li key={row.title} className="text-xs"><span className="font-medium">{row.title}.</span> {row.base}</li>
                  ))}
                </ul>
              ) : null}
              {turn.block?.kind === "stays" ? (
                <ol className="mt-2 grid gap-1">
                  {turn.block.rows.map((row) => (
                    <li key={row.id} className="text-xs"><span className="font-medium">{row.name}.</span> {row.reason}</li>
                  ))}
                </ol>
              ) : null}
              {turn.block?.kind === "price" ? <p className="mt-1 text-xs font-medium">{turn.block.line}</p> : null}
              {(turn.source === "stay" || turn.tripweave) && confirmationCode ? (
                <p className="mt-1 text-xs text-muted">{guestLabel("askFromStay")}</p>
              ) : null}
              {turn.action === "car" && carAvailable && !carOn ? (
                <Button type="button" size="sm" variant="outline" className="mt-2" onClick={requestCar}>
                  {guestLabel("askCarButton")}
                </Button>
              ) : null}
              {turn.action === "voucher" && confirmationCode ? (
                <Button asChild size="sm" variant="outline" className="mt-2">
                  <Link to="/voucher/$code" params={{ code: confirmationCode }}>
                    {guestLabel("askOpenVoucher")}
                  </Link>
                </Button>
              ) : null}
              {turn.action === "email" && foreign ? (
                <Button type="button" size="sm" variant="outline" className="mt-2" onClick={emailChecklist}>
                  {guestLabel("askEmail")}
                </Button>
              ) : null}
              {turn.map.length > 0 ? (
                <div className="map-frame mt-3 h-44 overflow-hidden rounded-md">
                  <MapplsMap markers={turn.map} title="Places in this answer" className="h-44 w-full" />
                </div>
              ) : null}
              {turn.chips.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {turn.chips.map((chip) => (
                    <a
                      key={chip.url}
                      className="ask-chip rounded-full border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-fg"
                      href={chip.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {chip.title}
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ))}
        {draft ? <p className="rounded-md bg-surface px-3 py-2 text-sm">{draft}</p> : null}
      </div>
      <label className="mt-3 block text-sm">
        <span className="sr-only">{guestLabel("askTitle")}</span>
        <textarea
          ref={field}
          value={question}
          maxLength={400}
          rows={2}
          placeholder={guestLabel("askPlaceholder")}
          className="mt-1 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm"
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey) return;
            event.preventDefault();
            ask();
          }}
        />
      </label>
      <Button type="button" variant="outline" className="mt-2" disabled={busy || !questionLongEnough(question)} onClick={() => ask()}>
        {busy ? guestLabel("askWorking") : guestLabel("askSend")}
      </Button>
      {mailNote ? <p className="mt-2 text-xs text-muted">{mailNote}</p> : null}
      {carNote ? <p className="mt-2 text-xs text-muted">{carNote}</p> : null}
    </div>
  );
}

type TurnReason = "not_configured" | "rate_limited" | "no_documents" | "unavailable" | "unauthorized";

function answerFor(reason: TurnReason): string {
  if (reason === "not_configured") return guestLabel("askOff");
  if (reason === "rate_limited") return guestLabel("askLimited");
  if (reason === "no_documents") return guestLabel("askNoDocuments");
  if (reason === "unauthorized") return guestLabel("askSignIn");
  return guestLabel("askFailed");
}
