import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { questionHasDocumentDigits } from "@/lib/arrival-ask";
import { SOURCES } from "@/lib/arrival-rules";
import { askNeedsSignIn } from "@/lib/ask-phrases";
import { IMD_PURI_URL, type AskReply } from "@/lib/ask-model";
import { presentAnswer } from "@/lib/ask-present";
import { getSessionUser } from "@/lib/auth/verify.server";
import { ORIGINS, type OriginId } from "@/lib/origins";
import { replyToAsk } from "@/lib/server/ask-reply";
import { allowRequest } from "@/lib/server/rate-limit";
import { packMap } from "@/lib/visit-places";
import { appendAskTurn, listAskTurns, takeAskSlot } from "@/lib/server/ask-store";

const turn = z.object({
  question: z.string().trim().min(1).max(400),
  answer: z.string().trim().min(1).max(1200),
});

const briefSchema = z.object({
  vibe: z.enum(["culture", "beach", "relax", "adventure"]).optional(),
  budget: z.enum(["value", "mid", "premium"]).optional(),
  style: z.enum(["solo", "couple", "family", "friends"]).optional(),
  nights: z.number().int().min(1).max(14).optional(),
  flexible: z.boolean().optional(),
  origin: z.string().trim().max(40).optional(),
  originCity: z.string().trim().max(80).optional(),
  arriveBy: z.enum(["fly", "train", "bus", "road"]).optional(),
  adults: z.number().int().min(0).max(12).optional(),
  children: z.number().int().min(0).max(12).optional(),
});

const schema = z.object({
  question: z.string().trim().min(2).max(400).refine((value) => value.length >= 3 || /^(ac|wx)$/i.test(value)),
  nationalities: z.array(z.string().regex(/^[A-Z]{2}$/)).max(12).optional().default([]),
  oci: z.array(z.boolean()).max(12).optional(),
  priorIndianVisa: z.array(z.boolean()).max(12).optional(),
  arrivalAirport: z.string().regex(/^[A-Z]{3}$/).optional(),
  checkIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  packageId: z.string().trim().max(80).optional(),
  roomId: z.string().trim().max(40).optional(),
  nights: z.number().int().min(1).max(14).optional(),
  arriveBy: z.enum(["fly", "train", "bus", "road"]).optional(),
  confirmationCode: z.string().trim().max(40).optional(),
  groupToken: z.string().trim().min(16).max(80).optional(),
  history: z.array(turn).max(4).optional(),
  subjectId: z.string().trim().max(80).optional(),
  placeIds: z.array(z.string().trim().max(40)).max(6).optional(),
  swaps: z.record(z.string().max(40), z.string().max(40)).optional(),
  brief: briefSchema.optional(),
});

const ORIGIN_IDS = new Set(ORIGINS.map((origin) => origin.id));

function cleanBrief(brief: z.infer<typeof briefSchema> | undefined) {
  if (!brief) return undefined;
  const origin = brief.origin && ORIGIN_IDS.has(brief.origin as OriginId) ? (brief.origin as OriginId) : undefined;
  return { ...brief, origin };
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

async function sessionUser(request: Request) {
  const header = request.headers.get("authorization");
  const bearer = header?.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : undefined;
  return getSessionUser(bearer);
}

type GroupOutcome =
  | { kind: "unauthorized" }
  | { kind: "rate_limited" }
  | { kind: "text"; text: string }
  | { kind: "public"; packageId: string }
  | { kind: "none" };

async function groupAsk(token: string, question: string, userId: string | null): Promise<GroupOutcome> {
  const { sha256Hex } = await import("@/lib/group/privacy");
  const { loadGroup } = await import("@/lib/server/group-store");
  const { memberIdFromCookie } = await import("@/lib/server/group-session");
  const { answerGroupQuestion } = await import("@/lib/group/ask");
  const { memberLabel } = await import("@/lib/group/privacy");
  const { getPackage } = await import("@/lib/packages");
  const doc = await loadGroup({ tokenHash: await sha256Hex(token) });
  if (!doc) return { kind: "unauthorized" };
  const cookieMember = await memberIdFromCookie(doc.trip.id);
  // A removed person's cookie no longer opens the group.
  const memberId = cookieMember && doc.members.some((member) => member.id === cookieMember && !member.leftAt) ? cookieMember : null;
  const organiser = Boolean(userId && userId === doc.trip.organiserUserId);
  if (!organiser && !memberId) return { kind: "unauthorized" };
  const me = organiser ? doc.members.find((member) => member.isOrganiser) : doc.members.find((member) => member.id === memberId);
  const share = me ? doc.shares.find((row) => row.memberId === me.id && row.status !== "void") : undefined;
  const hotel = doc.trip.lockedPackageId ? getPackage(doc.trip.lockedPackageId) : undefined;
  const text = answerGroupQuestion(question, {
    role: organiser ? "organiser" : "member",
    status: doc.trip.status,
    checkIn: doc.trip.checkIn,
    nights: doc.trip.nights,
    myShareInr: share?.amountInr ?? null,
    payDeadlineAt: doc.trip.payDeadlineAt,
    hotelName: hotel?.name ?? null,
    unpaidLabels: doc.shares.filter((row) => row.status === "open").map((row) => {
      const member = doc.members.find((item) => item.id === row.memberId);
      return member ? memberLabel(member.displayName) : "Guest";
    }),
  });
  if (!text) {
    return hotel ? { kind: "public", packageId: hotel.id } : { kind: "none" };
  }
  const slot = organiser && userId ? userId : `group:${memberId ?? "visitor"}`;
  if (!(await takeAskSlot(slot))) return { kind: "rate_limited" };
  return { kind: "text", text };
}

const LINK_ALLOW = [
  ...Object.values(SOURCES).map((source) => source.url),
  IMD_PURI_URL,
  "https://www.mappls.com/",
];

function streamStructured(reply: AskReply, save?: { userId: string; question: string; code?: string }) {
  const packed = packMap(reply.text, reply.markers);
  const view = presentAnswer(reply.text, LINK_ALLOW);
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (value: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
      try {
        if (save?.code && save.userId !== "public") await appendAskTurn(save.userId, save.code, save.question, packed);
        send({
          type: "done",
          answer: view.prose,
          chips: view.chips,
          tripweave: view.tripweave,
          map: reply.markers,
          source: reply.source ?? null,
          action: reply.action ?? null,
          block: reply.block ?? null,
          subjectId: reply.subjectId ?? null,
          placeIds: reply.placeIds ?? [],
        });
      } catch (err) {
        console.error("[ask]", err instanceof Error ? err.name : "failed");
        send({ type: "error", reason: "unavailable" });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function streamAnswer(text: string, userId: string, question: string, code?: string) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (value: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
      try {
        if (code && userId !== "group") await appendAskTurn(userId, code, question, text);
        send({ type: "done", answer: text, chips: [], tripweave: true, map: [] });
      } catch (err) {
        console.error("[ask]", err instanceof Error ? err.name : "failed");
        send({ type: "error", reason: "unavailable" });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export const Route = createFileRoute("/api/ask")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await sessionUser(request);
        if (!user) return json({ ok: false, reason: "unauthorized" }, 401);
        const code = new URL(request.url).searchParams.get("confirmationCode")?.trim() ?? "";
        if (!/^[A-Za-z0-9-]{3,40}$/.test(code)) return json({ turns: [] });
        const turns = await listAskTurns(user.id, code);
        return json({ turns });
      },
      POST: async ({ request }) => {
        const user = await sessionUser(request);
        let data: z.infer<typeof schema>;
        try {
          data = schema.parse(await request.json());
        } catch {
          return json({ ok: false, reason: "unavailable" }, 400);
        }
        const asked = [data.question, ...(data.history ?? []).map((row) => row.question)];
        if (asked.some((question) => questionHasDocumentDigits(question))) {
          return json({ ok: false, reason: "no_documents" });
        }
        const group = data.groupToken ? await groupAsk(data.groupToken, data.question, user?.id ?? null) : null;
        if (group?.kind === "unauthorized") return json({ ok: false, reason: "unauthorized" }, 401);
        if (group?.kind === "rate_limited") return json({ ok: false, reason: "rate_limited" });
        if (group?.kind === "text") {
          return streamAnswer(group.text, user?.id ?? "group", data.question, data.confirmationCode);
        }
        const lockedId = group?.kind === "public" ? group.packageId : undefined;
        const brief = cleanBrief(data.brief);
        const catalog = { ...data, brief, confirmationCode: undefined as string | undefined };
        if (!user) {
          if (askNeedsSignIn(data.question)) return json({ ok: false, reason: "unauthorized" }, 401);
          if (!allowRequest("ask-public", 30, 60 * 60_000)) return json({ ok: false, reason: "rate_limited" });
          const reply = await replyToAsk({ ...catalog, packageId: lockedId ?? data.packageId, userId: "public" });
          return streamStructured(reply);
        }
        if (lockedId) {
          if (!allowRequest("ask-public", 30, 60 * 60_000)) return json({ ok: false, reason: "rate_limited" });
          const reply = await replyToAsk({ ...catalog, packageId: lockedId, userId: user.id });
          return streamStructured(reply);
        }
        if (!(await takeAskSlot(user.id))) return json({ ok: false, reason: "rate_limited" });
        const reply = await replyToAsk({ ...data, brief, userId: user.id });
        return streamStructured(reply, { userId: user.id, question: data.question, code: data.confirmationCode });
      },
    },
  },
});
