import { Cloud, CloudFog, CloudLightning, CloudRain, Sun, TriangleAlert } from "lucide-react";
import type { ForecastDay, SkyIcon } from "@/lib/ask-model";

const ICONS: Record<SkyIcon, typeof Cloud> = {
  fog: CloudFog,
  storm: CloudLightning,
  rain: CloudRain,
  cloud: Cloud,
  clear: Sun,
};

function shortSky(sky: string): string {
  const clean = sky.replace(/\s+/g, " ").trim();
  if (clean.length <= 28) return clean;
  return clean.split(/\s+/).slice(0, 3).join(" ");
}

function shortWarning(warning: string): string {
  const clean = warning.replace(/\s+/g, " ").trim();
  if (clean.length <= 32) return clean;
  return `${clean.slice(0, 31).trimEnd()}…`;
}

function isQuiet(warning: string): boolean {
  return /no warning|^nil$/i.test(warning.trim());
}

/** Today's Puri reading. Hidden by the caller when there is no day. */
export function PuriWeatherPill({ day, placement }: { day: ForecastDay; placement: "cover" | "inline" }) {
  const alert = !isQuiet(day.warning);
  const Icon = alert ? TriangleAlert : ICONS[day.icon] ?? Cloud;
  const detail = alert ? shortWarning(day.warning) : `${day.min}–${day.max}° ${shortSky(day.sky)}`;
  const className =
    placement === "cover"
      ? "pointer-events-none absolute right-3 top-14 z-20 inline-flex max-w-xs items-center gap-1 rounded-full bg-elevated/95 px-3 py-1 text-xs font-medium text-fg"
      : "inline-flex max-w-xs items-center gap-1 rounded-full bg-elevated/95 px-3 py-1 text-xs font-medium text-fg";
  return (
    <span className={className}>
      <Icon className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{detail}</span>
      <span className="shrink-0 text-muted">Puri</span>
    </span>
  );
}
