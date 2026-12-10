import type { ForecastDay, LocalBulletin, SkyIcon } from "./ask-model.ts";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function cells(row: string): string[] {
  return [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)]
    .map((match) =>
      match[1]
        .replace(/<[^>]+>/g, " ")
        .replace(/&deg;/g, "°")
        .replace(/&amp;/g, "&")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((cell) => cell.length > 0);
}

function monthIndex(name: string): number {
  return MONTHS.indexOf(name.slice(0, 3).toLowerCase());
}

/** Sky words from the IMD cell. "No warning" is not a sky. */
export function skyIcon(sky: string): SkyIcon {
  const text = sky.toLowerCase();
  if (/fog|mist/.test(text)) return "fog";
  if (/thunder|lightning|squall/.test(text)) return "storm";
  if (/rain|shower|drizzle/.test(text)) return "rain";
  if (/cloud|overcast/.test(text)) return "cloud";
  if (/\bclear\b/.test(text)) return "clear";
  return "cloud";
}

/**
 * Read the Puri city bulletin.
 * The observation row is optional. Forecast rows are date, min, max, then the sky and the warning.
 * A short sky such as "Moderate Fog" and a "No warning" cell are valid.
 */
export function parsePuriBulletin(html: string): LocalBulletin {
  const dated = html.match(/Dated\s*:\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})/i)?.[1]?.trim();
  if (!dated) return { ok: false };
  const datedMonth = monthIndex(dated.split(/\s+/)[0] ?? "");
  const datedYear = Number(dated.match(/\d{4}/)?.[0]);
  if (datedMonth < 0 || !Number.isFinite(datedYear)) return { ok: false };

  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((match) => cells(match[1]));
  const observedRow = rows.find(
    (row) => row.some((cell) => /°C/i.test(cell)) && !/^\d{1,2}-[A-Za-z]{3}$/.test(row[0] ?? ""),
  );
  let observed = "";
  if (observedRow) {
    const temps = observedRow.filter((cell) => /°C/i.test(cell));
    if (temps[0] && temps[1]) observed = `Observed on ${dated}: max ${temps[0]}, min ${temps[1]}.`;
  }

  const days: ForecastDay[] = [];
  for (const row of rows) {
    const label = row[0] ?? "";
    const dateMatch = label.match(/^(\d{1,2})-([A-Za-z]{3})$/);
    if (!dateMatch) continue;
    const min = Number(row[1]);
    const max = Number(row[2]);
    if (!Number.isFinite(min) || !Number.isFinite(max)) continue;
    const prose = row.slice(3).filter((cell) => /[A-Za-z]/.test(cell));
    const sky = prose[0];
    if (!sky) continue;
    const warning = prose[1] ?? "No warning";
    const mon = monthIndex(dateMatch[2] ?? "");
    if (mon < 0) continue;
    const year = mon < datedMonth ? datedYear + 1 : datedYear;
    const iso = `${year}-${String(mon + 1).padStart(2, "0")}-${dateMatch[1]!.padStart(2, "0")}`;
    days.push({ label, iso, min, max, sky, warning, icon: skyIcon(sky) });
  }
  if (days.length === 0) return { ok: false };
  const first = days[0]!;
  return {
    ok: true,
    observed,
    today: `${first.label}, ${first.min} to ${first.max}°C, ${first.sky}.`,
    warning: first.warning,
    dated,
    days,
  };
}
