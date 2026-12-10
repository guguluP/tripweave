import { normalizeAsk } from "@/lib/ask-phrases";
import { answerAsk, needsLocalConditions, type AskReply } from "@/lib/ask-model";
import { groundingPacket } from "@/lib/arrival-ask";
import { isCountryCode } from "@/lib/countries";
import { getPackage, type Brief } from "@/lib/packages";
import { stayPin } from "@/lib/places";
import { findOwnBookingByCode } from "@/lib/server/booking-lookup";
import { puriBulletin } from "@/lib/server/local-conditions";
import { roadLegs } from "@/lib/server/road-route";
import { isVisitQuestion, knownVisitPlaceIds, visitTargets } from "@/lib/visit-places";
import { ensurePublicStayFacts } from "@/lib/server/stay-listing";

export type AskReplyInput = {
  question: string;
  nationalities?: string[];
  oci?: boolean[];
  priorIndianVisa?: boolean[];
  arrivalAirport?: string;
  checkIn?: string;
  packageId?: string;
  roomId?: string;
  nights?: number;
  arriveBy?: "fly" | "train" | "bus" | "road";
  confirmationCode?: string;
  history?: { question: string; answer: string }[];
  userId: string;
  swaps?: Record<string, string>;
  brief?: Partial<Brief>;
  subjectId?: string;
  placeIds?: string[];
};

/** Owned facts, one booking row, and the Puri bulletin only when the question asks for it. */
export async function replyToAsk(input: AskReplyInput): Promise<AskReply> {
  await ensurePublicStayFacts();
  const nationalities = (input.nationalities ?? []).filter((code) => isCountryCode(code));
  let packageId = input.packageId;
  let roomId = input.roomId;
  let checkIn = input.checkIn;
  let nights = input.nights;
  let amountInr: number | null = null;
  let status: string | null = null;
  if (input.confirmationCode) {
    const own = await findOwnBookingByCode(input.userId, input.confirmationCode);
    if (own) {
      packageId = own.packageId;
      roomId = own.roomId || roomId;
      checkIn = own.checkIn;
      nights = own.nights;
      amountInr = own.amountInr;
      status = own.status;
    }
  }
  const packet = groundingPacket({
    nationalities,
    oci: input.oci,
    priorIndianVisa: input.priorIndianVisa,
    arrivalAirport: input.arrivalAirport,
    checkIn,
    packageId,
    roomId,
    nights,
    arriveBy: input.arriveBy,
    amountInr,
    status,
  });
  const normalized = normalizeAsk(input.question);
  const knownPlaces = new Set(knownVisitPlaceIds());
  const placeIds = (input.placeIds ?? []).filter((id) => knownPlaces.has(id)).slice(0, 6);
  const back = /\bback to this hotel\b/.test(normalized);
  const subjectId = !back && input.subjectId && getPackage(input.subjectId) ? input.subjectId : undefined;
  const mapId = subjectId ?? packageId;
  const bulletin = needsLocalConditions(normalized) ? await puriBulletin() : null;
  const named = mapId ? getPackage(mapId) : undefined;
  const from = mapId ? stayPin(mapId, named?.name ?? mapId) : null;
  const roads = from && isVisitQuestion(normalized, placeIds) ? await roadLegs(from, visitTargets(normalized, placeIds)) : [];
  return answerAsk(input.question, packet, {
    history: input.history,
    arriveBy: input.arriveBy,
    bulletin,
    from,
    roads,
    packageId,
    roomId,
    nights,
    checkIn,
    swaps: input.swaps,
    brief: input.brief,
    subjectId,
    placeIds,
    confirmationCode: input.confirmationCode,
  });
}
