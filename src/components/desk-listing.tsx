import { useEffect, useState } from "react";
import { INCLUDE_ICON, type IncludeLabel } from "@/lib/include-icons";
import { PACKAGES, getPackage } from "@/lib/packages";
import { deskFor } from "@/lib/hotel-desk";
import { hasCatalogPin, stayPin } from "@/lib/places";
import { pushBanner } from "@/lib/banners";
import { readinessLine, type StayFacts } from "@/lib/stay-listing";
import { setStayFacts, stayFacts } from "@/lib/catalog-store";
import { savedListingLine } from "@/lib/ask-intents";
import {
  deskAddStay,
  deskCommitPhoto,
  deskLoadListing,
  deskPreparePhoto,
  deskSaveListing,
} from "@/lib/server/stay-listing";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { DeskPick, DeskStepper } from "@/components/desk-ui";
import { IncludeChip } from "@/components/include-chip";

type RoomDraft = StayFacts["rooms"][number];

const INCLUDE_LABELS = Object.keys(INCLUDE_ICON) as IncludeLabel[];

export function DeskListing({
  token,
  packageId,
  onAdded,
  onRooms,
}: {
  token: string;
  packageId: string;
  onAdded: (packageId: string, name: string) => void;
  onRooms: (rooms: { id: string; name: string }[]) => void;
}) {
  const catalog = PACKAGES.some((stay) => stay.id === packageId);
  const lockedPin = hasCatalogPin(packageId);
  const [facts, setFacts] = useState<StayFacts | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<StayFacts["category"]>("Hotel");
  const [legalName, setLegalName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [addr1, setAddr1] = useState("");
  const [city, setCity] = useState("");
  const [province, setProvince] = useState("Odisha");
  const [postalCode, setPostalCode] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [price, setPrice] = useState("");
  const [tariff, setTariff] = useState("");
  const [gstin, setGstin] = useState("");
  const [formIii, setFormIii] = useState(false);
  const [includes, setIncludes] = useState<IncludeLabel[]>([]);
  const [checkIn, setCheckIn] = useState("14:00");
  const [checkOut, setCheckOut] = useState("12:00");
  const [smoking, setSmoking] = useState<StayFacts["policies"]["smoking"]>("no");
  const [pets, setPets] = useState<StayFacts["policies"]["pets"]>("no");
  const [rooms, setRooms] = useState<RoomDraft[]>([]);
  const [tag, setTag] = useState<StayFacts["photos"][number]["tag"]>("Exterior");
  const [photoRoom, setPhotoRoom] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [freshKey, setFreshKey] = useState("");
  const [addName, setAddName] = useState("");
  const [addLat, setAddLat] = useState("");
  const [addLng, setAddLng] = useState("");

  const apply = (row: StayFacts) => {
    setFacts(row);
    setName(row.name);
    setCategory(row.category);
    setLegalName(row.legalName);
    setEmail(row.deskEmail);
    setPhone(row.phoneE164);
    setAddr1(row.addr1);
    setCity(row.city);
    setProvince(row.province || "Odisha");
    setPostalCode(row.postalCode);
    setLatitude(row.latitude == null ? "" : String(row.latitude));
    setLongitude(row.longitude == null ? "" : String(row.longitude));
    setPrice(row.pricePerNight == null ? "" : String(row.pricePerNight));
    setTariff(row.tariffBeforeTax == null ? "" : String(row.tariffBeforeTax));
    setGstin(row.gstin);
    setFormIii(row.formIii);
    setIncludes(row.includes);
    setCheckIn(row.policies.checkIn);
    setCheckOut(row.policies.checkOut);
    setSmoking(row.policies.smoking);
    setPets(row.policies.pets);
    setRooms(row.rooms);
    onRooms(row.rooms.map((room) => ({ id: room.id, name: room.name })));
    if (row.status !== "draft") {
      setStayFacts([...stayFacts().filter((item) => item.packageId !== row.packageId), row]);
    }
  };

  useEffect(() => {
    let cancel = false;
    setFreshKey("");
    deskLoadListing({ data: { deskToken: token, packageId } })
      .then((row) => {
        if (cancel) return;
        if (row) {
          apply(row);
          return;
        }
        const pkg = getPackage(packageId);
        const desk = deskFor(packageId);
        const pin = stayPin(packageId, pkg?.name ?? packageId);
        setFacts(null);
        setName(pkg?.name ?? "");
        setCategory("Hotel");
        setLegalName(desk.legalName ?? "");
        setEmail(desk.email === "tripweavedesk@gmail.com" ? "" : desk.email);
        setPhone(desk.phone ?? "");
        setAddr1("");
        setCity(pkg?.destination === "Puri" ? "Puri" : "");
        setProvince("Odisha");
        setPostalCode("");
        setLatitude(pin ? String(pin.lat) : "");
        setLongitude(pin ? String(pin.lng) : "");
        setPrice(pkg ? String(pkg.pricePerNight) : "");
        setTariff("");
        setGstin(desk.gstin ?? "");
        setFormIii(false);
        setIncludes((pkg?.includes ?? []).filter((item): item is IncludeLabel => item in INCLUDE_ICON));
        setCheckIn("14:00");
        setCheckOut("12:00");
        setSmoking("no");
        setPets("no");
        const seeded = (pkg?.rooms ?? []).slice(0, 8).map((room, index) => ({
          id: room.id,
          name: room.name,
          occupancy: room.occupancy,
          deltaPerNight: index === 0 ? 0 : room.deltaPerNight,
          bed: "Double" as const,
          privateBathroom: true,
        }));
        setRooms(seeded);
        onRooms(seeded.map((room) => ({ id: room.id, name: room.name })));
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [packageId, token]);

  const listing = (): Record<string, unknown> => ({
    name,
    category,
    legalName,
    deskEmail: email,
    phoneE164: phone,
    addr1,
    city,
    province,
    postalCode,
    latitude: lockedPin ? null : latitude,
    longitude: lockedPin ? null : longitude,
    pricePerNight: price === "" ? null : Number(price),
    tariffBeforeTax: tariff === "" ? null : Number(tariff),
    gstin,
    formIii,
    includes,
    rooms: rooms.map((room, index) => ({ ...room, deltaPerNight: index === 0 ? 0 : room.deltaPerNight })),
    policies: { checkIn, checkOut, smoking, pets },
  });

  const save = () => {
    setBusy(true);
    void deskSaveListing({ data: { deskToken: token, packageId, listing: listing() } })
      .then((result) => {
        setBusy(false);
        if (!result.ok) {
          pushBanner({ title: "Could not save the listing", body: result.message, tone: "danger" });
          return;
        }
        apply(result.facts);
        pushBanner({ title: result.status === "draft" ? "Draft saved" : "Listing saved", body: name, tone: "ok" });
      })
      .catch((error: unknown) => {
        setBusy(false);
        pushBanner({
          title: "Could not save the listing",
          body: error instanceof Error ? error.message : "Try again.",
          tone: "danger",
        });
      });
  };

  const upload = () => {
    if (!file) return;
    setBusy(true);
    void deskPreparePhoto({
      data: {
        deskToken: token,
        packageId,
        contentType: file.type,
        bytes: file.size,
        roomId: photoRoom || undefined,
        tag,
      },
    })
      .then(async (prepared) => {
        if (!prepared.ok) return prepared;
        const sent = await fetch(prepared.signedUrl, {
          method: "PUT",
          body: file,
          headers: { "Content-Type": file.type },
        });
        if (!sent.ok) return { ok: false as const, message: "The photo did not upload." };
        return deskCommitPhoto({
          data: { deskToken: token, packageId, path: prepared.path, roomId: photoRoom || undefined, tag },
        });
      })
      .then((result) => {
        setBusy(false);
        if (!result.ok) {
          pushBanner({ title: "Could not add the photo", body: result.message, tone: "danger" });
          return;
        }
        setFile(null);
        pushBanner({ title: "Photo added", tone: "ok" });
        void deskLoadListing({ data: { deskToken: token, packageId } }).then((row) => {
          if (row) apply(row);
        });
      });
  };

  const addStay = () => {
    setBusy(true);
    void deskAddStay({
      data: {
        deskToken: token,
        parentPackageId: packageId,
        name: addName,
        latitude: Number(addLat),
        longitude: Number(addLng),
      },
    }).then((result) => {
      setBusy(false);
      if (!result.ok) {
        pushBanner({ title: "Could not add the stay", body: result.message, tone: "danger" });
        return;
      }
      setFreshKey(result.deskKey);
      setAddName("");
      onAdded(result.packageId, addName);
    });
  };

  const score = facts ? readinessLine(facts) : "";
  const preview = facts && facts.status !== "draft" ? savedListingLine(packageId) : null;

  return (
    <Card className="mt-8 space-y-4 p-5 shadow-none">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="eyebrow">Listing</p>
          <h2 className="mt-1 font-display text-xl">The stay</h2>
        </div>
        {score ? <p className="text-sm text-muted">{score}</p> : null}
        {preview ? <p className="w-full text-sm text-muted">{preview}</p> : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Label>
          Name
          <Input className="mt-1" value={name} onChange={(event) => setName(event.target.value)} />
        </Label>
        <div className="sm:col-span-2">
          <DeskPick
            label="Category"
            value={category}
            options={["Hotel", "Resort", "Guest house", "Homestay", "Heritage"].map((item) => ({
              id: item,
              label: item,
            }))}
            onChange={(id) => setCategory(id as StayFacts["category"])}
          />
        </div>
        <Label>
          Legal name
          <Input className="mt-1" value={legalName} onChange={(event) => setLegalName(event.target.value)} />
        </Label>
        <Label>
          Reservation email
          <Input className="mt-1" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </Label>
        <Label>
          Phone
          <Input className="mt-1" value={phone} onChange={(event) => setPhone(event.target.value)} />
        </Label>
        <Label>
          GSTIN
          <Input className="mt-1" value={gstin} onChange={(event) => setGstin(event.target.value.toUpperCase())} />
        </Label>
        <Label className="sm:col-span-2">
          Street
          <Input className="mt-1" value={addr1} onChange={(event) => setAddr1(event.target.value)} />
        </Label>
        <div className="sm:col-span-2">
          <DeskPick
            label="City"
            value={city}
            options={["Puri", "Konark", "Satapada"].map((item) => ({ id: item, label: item }))}
            onChange={setCity}
          />
        </div>
        <Label>
          State
          <Input className="mt-1" value={province} onChange={(event) => setProvince(event.target.value)} />
        </Label>
        <Label>
          PIN
          <Input className="mt-1" inputMode="numeric" value={postalCode} onChange={(event) => setPostalCode(event.target.value)} />
        </Label>
        <Label>
          Nightly rate
          <Input className="mt-1" inputMode="numeric" value={price} onChange={(event) => setPrice(event.target.value)} />
        </Label>
        <Label>
          Tariff before tax
          <Input className="mt-1" inputMode="numeric" value={tariff} onChange={(event) => setTariff(event.target.value)} />
        </Label>
        {lockedPin ? (
          <p className="text-sm text-muted sm:col-span-2">
            Pin {latitude && longitude ? `${latitude}, ${longitude}` : "on file"}
          </p>
        ) : (
          <>
            <Label>
              Latitude
              <Input className="mt-1" value={latitude} onChange={(event) => setLatitude(event.target.value)} />
            </Label>
            <Label>
              Longitude
              <Input className="mt-1" value={longitude} onChange={(event) => setLongitude(event.target.value)} />
            </Label>
          </>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Button type="button" variant={formIii ? "default" : "outline"} onClick={() => setFormIii((value) => !value)}>
          Form III user
        </Button>
        <Label>
          Check-in
          <Input className="mt-1" value={checkIn} onChange={(event) => setCheckIn(event.target.value)} />
        </Label>
        <Label>
          Check-out
          <Input className="mt-1" value={checkOut} onChange={(event) => setCheckOut(event.target.value)} />
        </Label>
        <DeskPick
          label="Smoking"
          value={smoking}
          options={[
            { id: "no", label: "No smoking" },
            { id: "designated", label: "Designated" },
          ]}
          onChange={(id) => setSmoking(id as StayFacts["policies"]["smoking"])}
        />
        <DeskPick
          label="Pets"
          value={pets}
          options={[
            { id: "no", label: "No pets" },
            { id: "on-request", label: "On request" },
            { id: "yes", label: "Pets" },
          ]}
          onChange={(id) => setPets(id as StayFacts["policies"]["pets"])}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {INCLUDE_LABELS.map((label) => {
          const on = includes.includes(label);
          return (
            <button
              key={label}
              type="button"
              aria-pressed={on}
              className={cn(
                "rounded-full transition-colors",
                on ? "ring-2 ring-primary" : "opacity-55 hover:opacity-100",
              )}
              onClick={() =>
                setIncludes((current) =>
                  current.includes(label) ? current.filter((item) => item !== label) : [...current, label],
                )
              }
            >
              <IncludeChip label={label} />
            </button>
          );
        })}
      </div>
      <div className="space-y-3">
        <h3 className="font-display text-lg">Rooms</h3>
        {rooms.map((room, index) => (
          <div key={room.id} className="space-y-3 rounded-lg border border-border bg-surface p-3">
            <div className="flex items-end gap-2">
              <Label className="min-w-0 flex-1">
                Room
                <Input
                  className="mt-1"
                  value={room.name}
                  onChange={(event) =>
                    setRooms((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, name: event.target.value } : item,
                      ),
                    )
                  }
                />
              </Label>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setRooms((current) => current.filter((_, itemIndex) => itemIndex !== index))}
              >
                Remove
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <DeskStepper
                label="Sleeps"
                value={room.occupancy}
                min={1}
                max={8}
                onChange={(occupancy) =>
                  setRooms((current) =>
                    current.map((item, itemIndex) => (itemIndex === index ? { ...item, occupancy } : item)),
                  )
                }
              />
              <Label>
                Nightly delta
                <Input
                  className="mt-2"
                  inputMode="numeric"
                  value={index === 0 ? 0 : room.deltaPerNight}
                  disabled={index === 0}
                  onChange={(event) =>
                    setRooms((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, deltaPerNight: Number(event.target.value) } : item,
                      ),
                    )
                  }
                />
              </Label>
            </div>
            <DeskPick
              label="Bed"
              value={room.bed}
              options={["King", "Queen", "Twin", "Double", "Single"].map((bed) => ({ id: bed, label: bed }))}
              onChange={(id) =>
                setRooms((current) =>
                  current.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, bed: id as RoomDraft["bed"] } : item,
                  ),
                )
              }
            />
          </div>
        ))}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            setRooms((current) => [
              ...current,
              {
                id: `room-${current.length + 1}`,
                name: "",
                occupancy: 2,
                deltaPerNight: 0,
                bed: "Double",
                privateBathroom: true,
              },
            ])
          }
        >
          Add room
        </Button>
      </div>
      <div className="space-y-4">
        <Label>
          Photo
          <Input className="mt-1" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        </Label>
        <DeskPick
          label="Tag"
          value={tag}
          options={["Exterior", "Room", "Bathroom", "Lobby", "Dining", "Pool"].map((item) => ({
            id: item,
            label: item,
          }))}
          onChange={(id) => setTag(id as typeof tag)}
        />
        <DeskPick
          label="For"
          value={photoRoom}
          options={[
            { id: "", label: "Property" },
            ...rooms.map((room) => ({ id: room.id, label: room.name || room.id })),
          ]}
          onChange={setPhotoRoom}
        />
        <Button type="button" variant="outline" disabled={busy || !file} onClick={upload}>
          Upload
        </Button>
      </div>
      {facts?.photos.length ? (
        <ul className="flex gap-2 overflow-auto">
          {facts.photos.map((photo) => (
            <li key={photo.sha256}>
              <img src={photo.displayPath} alt="" className="h-16 w-24 rounded-md object-cover" />
            </li>
          ))}
        </ul>
      ) : null}
      <Button type="button" disabled={busy || !packageId} onClick={save}>
        Save listing
      </Button>
      {catalog ? (
        <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-[1fr_8rem_8rem_auto] sm:items-end">
          <Label>
            New stay
            <Input className="mt-1" value={addName} onChange={(event) => setAddName(event.target.value)} />
          </Label>
          <Label>
            Latitude
            <Input className="mt-1" value={addLat} onChange={(event) => setAddLat(event.target.value)} />
          </Label>
          <Label>
            Longitude
            <Input className="mt-1" value={addLng} onChange={(event) => setAddLng(event.target.value)} />
          </Label>
          <Button type="button" variant="outline" disabled={busy || addName.trim().length < 2} onClick={addStay}>
            Add a stay
          </Button>
        </div>
      ) : null}
      {freshKey ? (
        <Label>
          Desk key
          <Input className="mt-1" readOnly value={freshKey} />
        </Label>
      ) : null}
    </Card>
  );
}
