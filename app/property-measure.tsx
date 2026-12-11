"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows and the Google Maps script are untyped here */
// House photo + satellite measuring tool.
//
// A customer's or member's profile (and the estimate editor) shows a photo of
// their house. Tapping it opens a full-screen satellite map where staff trace
// the driveway, patio, house, fence and so on. Each shape is saved right away
// to property_measurements, and per-sq-ft / per-foot estimate lines can use
// the numbers as their quantity (MeasurementsContext).
//
// Google Maps needs the GOOGLE_MAPS_BROWSER_KEY secret (maps-config edge
// function) and the measurements table (20261223100000_property_measurements.sql).
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase as db } from "./supabase";
import { useSubpage } from "./nav-stack";
import { Icon } from "./theme/icons";
import {
  measureTypesFrom,
  suggestionsFor,
  typesFor,
  type MeasureType,
  type Suggestion,
  colorFor,
  measure,
  measurementTotals,
  measurementValue,
  propertyAddress,
  satellitePhotoUrl,
  streetPhotoUrl,
  type LatLng,
  type MeasureKind,
  type Measurement,
} from "./measure-math";
import "./property-measure.css";

export const NEEDS_MEASURE_SQL =
  "Measurements need a database update. Run supabase/migrations/20261223100000_property_measurements.sql in Supabase, then refresh.";

/* ------------------------------------------------------------------ */
/* Google key + script                                                 */
/* ------------------------------------------------------------------ */

type MapsConfig = { enabled: boolean; key?: string; error?: string };
let configPromise: Promise<MapsConfig> | null = null;

/** The browser key, asked for once per page load. */
export function mapsConfig(organizationId: string): Promise<MapsConfig> {
  if (!configPromise) {
    configPromise = db.functions
      .invoke("maps-config", { body: { organization_id: organizationId } })
      .then(({ data, error }) => {
        if (error || data?.error) {
          configPromise = null; // try again next time
          return { enabled: false, error: data?.error || error?.message || "Maps could not be loaded." };
        }
        return { enabled: Boolean(data?.enabled && data?.key), key: data?.key };
      })
      .catch((e) => {
        configPromise = null;
        return { enabled: false, error: String(e?.message || e) };
      });
  }
  return configPromise;
}

function useMapsConfig(organizationId: string) {
  const [config, setConfig] = useState<MapsConfig | null>(null);
  useEffect(() => {
    let live = true;
    mapsConfig(organizationId).then((c) => live && setConfig(c));
    return () => {
      live = false;
    };
  }, [organizationId]);
  return config;
}

let scriptPromise: Promise<any> | null = null;
function loadGoogleMaps(key: string): Promise<any> {
  const w = window as any;
  if (w.google?.maps?.Map) return Promise.resolve(w.google);
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      w.__rewashMapsReady = () => resolve(w.google);
      // Google calls this when the key is refused (wrong site, API off, billing).
      w.gm_authFailure = () => reject(new Error("Google refused the maps key. Check the key's website restriction and that Maps JavaScript API is turned on."));
      const s = document.createElement("script");
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=__rewashMapsReady`;
      s.async = true;
      s.onerror = () => {
        scriptPromise = null;
        reject(new Error("Google Maps could not be loaded. Check the connection and try again."));
      };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */

const missingTable = (error: any) =>
  Boolean(error) && (error.code === "42P01" || error.code === "PGRST205" || /property_measurements/.test(String(error.message || "")));

/** Estimate lines read the open customer's measurements from here. */
export const MeasurementsContext = createContext<Measurement[]>([]);
export const useMeasurements = () => useContext(MeasurementsContext);

function usePropertyMeasurements(propertyId: string) {
  const [property, setProperty] = useState<any>(null),
    [list, setList] = useState<Measurement[]>([]),
    [needsSql, setNeedsSql] = useState(false),
    [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    if (!propertyId) {
      setProperty(null);
      setList([]);
      setLoaded(true);
      return;
    }
    const [p, m] = await Promise.all([
      db.from("properties").select("*").eq("id", propertyId).maybeSingle(),
      db.from("property_measurements").select("*").eq("property_id", propertyId).order("created_at"),
    ]);
    setProperty(p.data || null);
    setNeedsSql(missingTable(m.error));
    if (m.error && !missingTable(m.error)) console.warn("Measurements not loaded:", m.error.message);
    setList(((m.data as any[]) || []).map((x) => ({ ...x, path: Array.isArray(x.path) ? x.path : [] })));
    setLoaded(true);
  }, [propertyId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  return { property, setProperty, list, setList, needsSql, loaded, reload: load };
}

/** The company's measurement list and price book, for names and suggested prices. */
export function useMeasureSetup(organizationId: string) {
  const [types, setTypes] = useState<MeasureType[]>(() => measureTypesFrom(null)),
    [catalog, setCatalog] = useState<any[]>([]);
  useEffect(() => {
    if (!organizationId) return;
    let live = true;
    Promise.all([
      db.from("organization_sales_settings").select("*").eq("organization_id", organizationId).maybeSingle(),
      db.from("organization_service_catalog").select("*").eq("organization_id", organizationId),
    ]).then(([settings, book]) => {
      if (!live) return;
      setTypes(measureTypesFrom(settings.data?.measure_types));
      setCatalog(book.data || []);
    });
    return () => {
      live = false;
    };
  }, [organizationId]);
  /** Adds a name to the company's list (owners and admins). */
  const addType = async (t: MeasureType) => {
    const next = [...types, t];
    const { error } = await db
      .from("organization_sales_settings")
      .upsert({ organization_id: organizationId, measure_types: next, updated_at: new Date().toISOString() }, { onConflict: "organization_id" });
    if (error) {
      if (/measure_types/.test(error.message)) return "Saving your own list needs a database update (supabase/migrations/20261224100000_measure_types.sql).";
      return /row-level|permission/i.test(error.message) ? "Only an owner or admin can change the list." : `Not saved: ${error.message}`;
    }
    setTypes(next);
    return "";
  };
  return { types, catalog, addType };
}

const cents = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/* ------------------------------------------------------------------ */
/* House photo card                                                    */
/* ------------------------------------------------------------------ */

/**
 * The house photo with its measurements. Tap to measure on satellite.
 * `onMeasurements` hands the current list to a parent (the estimate editor).
 */
export function HouseMeasureCard({
  organizationId,
  propertyId,
  showToast,
  compact = false,
  onMeasurements,
  onAddSuggestion,
}: {
  organizationId: string;
  propertyId: string;
  showToast: (s: string) => void;
  compact?: boolean;
  onMeasurements?: (list: Measurement[]) => void;
  /** Estimate editor: add a suggested price book line. */
  onAddSuggestion?: (s: Suggestion, m: Measurement) => void;
}) {
  const config = useMapsConfig(organizationId);
  const setup = useMeasureSetup(organizationId);
  const data = usePropertyMeasurements(propertyId);
  const { property, list, needsSql } = data;
  const [open, setOpen] = useState(false),
    [photo, setPhoto] = useState<"street" | "satellite">("street"),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    onMeasurements?.(list);
  }, [list, onMeasurements]);
  useEffect(() => {
    // A new house starts on the street photo again.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPhoto("street");
    setFailed(false);
  }, [propertyId]);

  if (!propertyId) return null;
  const key = config?.key || "";
  const address = propertyAddress(property);
  const totals = measurementTotals(list);
  const src = !key ? "" : photo === "street" ? streetPhotoUrl(key, property) : satellitePhotoUrl(key, property, list);
  const canMeasure = Boolean(key && address && !needsSql);
  const start = () => {
    if (needsSql) return showToast(NEEDS_MEASURE_SQL);
    if (!address) return showToast("Add the service address first.");
    if (config && !config.enabled) return showToast(config.error || "Maps aren't set up yet. Add the Google Maps browser key in Supabase.");
    if (!key) return;
    setOpen(true);
  };

  return (
    <section className={`pm-card ${compact ? "is-compact" : ""}`}>
      <button type="button" className="pm-photo" onClick={start} aria-label={`Measure ${address || "this property"} on satellite`} disabled={!config}>
        {src && !failed ? (
          <img
            key={src}
            src={src}
            alt={photo === "street" ? `Street view of ${address}` : `Satellite view of ${address}`}
            loading="lazy"
            onError={() => (photo === "street" ? setPhoto("satellite") : setFailed(true))}
          />
        ) : (
          <span className="pm-photo-empty">
            <Icon name="home" size={28} />
            <small>
              {!config
                ? "Loading…"
                : !address
                  ? "No service address yet"
                  : config.enabled
                    ? "No photo for this address"
                    : "Maps aren't set up yet"}
            </small>
          </span>
        )}
        {canMeasure && (
          <span className="pm-photo-cta">
            <Icon name="plus" size={14} /> {list.length ? "Measure more" : "Measure on satellite"}
          </span>
        )}
      </button>
      {key && address && !failed && (
        <div className="pm-photo-switch" role="group" aria-label="Photo">
          <button type="button" className={photo === "street" ? "active" : ""} onClick={() => setPhoto("street")}>
            Street
          </button>
          <button type="button" className={photo === "satellite" ? "active" : ""} onClick={() => setPhoto("satellite")}>
            Satellite
          </button>
        </div>
      )}
      <div className="pm-summary">
        {needsSql ? (
          <p className="ds-note">{NEEDS_MEASURE_SQL}</p>
        ) : list.length ? (
          <>
            <ul className="pm-chips">
              {list.map((m, i) => (
                <li key={m.id}>
                  <span className="pm-dot" style={{ background: colorFor(i) }} />
                  <b>{m.label}</b> {measurementValue(m)}
                  {!onAddSuggestion && suggestionsFor(m, setup.types, setup.catalog)[0] ? (
                    <span className="pm-price">~{cents(suggestionsFor(m, setup.types, setup.catalog)[0].cents)}</span>
                  ) : null}
                </li>
              ))}
            </ul>
            {onAddSuggestion && list.some((m) => suggestionsFor(m, setup.types, setup.catalog).length) && (
              <div className="pm-suggest">
                <span>Suggested from your price book:</span>
                {list.flatMap((m) =>
                  suggestionsFor(m, setup.types, setup.catalog).map((sg) => (
                    <button type="button" key={`${m.id}-${sg.service.id}`} onClick={() => onAddSuggestion(sg, m)}>
                      <Icon name="plus" size={13} /> {sg.service.name} · {measurementValue(m)} · <b>{cents(sg.cents)}</b>
                      {sg.minimumApplied ? <small> (minimum)</small> : null}
                    </button>
                  )),
                )}
              </div>
            )}
            {list.length > 1 && (
              <p className="ds-note">
                {totals.squareFeet ? `${Math.round(totals.squareFeet).toLocaleString("en-US")} sq ft measured` : ""}
                {totals.squareFeet && totals.linearFeet ? " · " : ""}
                {totals.linearFeet ? `${Math.round(totals.linearFeet).toLocaleString("en-US")} ft of lines` : ""}
              </p>
            )}
          </>
        ) : config && !config.enabled && !config.error ? (
          <p className="ds-note">Maps aren&apos;t set up yet. Add the Google Maps browser key to turn on photos and measuring.</p>
        ) : config?.error ? (
          <p className="ds-note">{config.error}</p>
        ) : (
          <p className="ds-note">Tap the photo to trace the driveway, patio or anything else on satellite.</p>
        )}
      </div>
      {open && key && property && (
        <MeasureTool
          apiKey={key}
          organizationId={organizationId}
          property={property}
          list={list}
          setList={data.setList}
          setup={setup}
          onPropertyLocated={(lat, lng) => data.setProperty((p: any) => (p ? { ...p, latitude: lat, longitude: lng } : p))}
          showToast={showToast}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Full-screen satellite measuring                                     */
/* ------------------------------------------------------------------ */

type Editing = { id: string | null; kind: MeasureKind; label: string; path: LatLng[]; isNew: boolean };

function MeasureTool({
  apiKey,
  organizationId,
  property,
  list,
  setList,
  setup,
  onPropertyLocated,
  showToast,
  onClose,
}: {
  apiKey: string;
  organizationId: string;
  property: any;
  list: Measurement[];
  setList: (fn: (l: Measurement[]) => Measurement[]) => void;
  setup: ReturnType<typeof useMeasureSetup>;
  onPropertyLocated: (lat: number, lng: number) => void;
  showToast: (s: string) => void;
  onClose: () => void;
}) {
  const mapEl = useRef<HTMLDivElement>(null),
    gRef = useRef<any>(null),
    mapRef = useRef<any>(null),
    shapesRef = useRef<Map<string, any>>(new Map()),
    labelsRef = useRef<any[]>([]),
    activeRef = useRef<any>(null),
    modeRef = useRef<"idle" | "drawing" | "editing">("idle");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading"),
    [error, setError] = useState(""),
    [mode, setMode] = useState<"idle" | "drawing" | "editing">("idle"),
    [editing, setEditing] = useState<Editing | null>(null),
    [busy, setBusy] = useState(false),
    [sheetOpen, setSheetOpen] = useState(true);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  const address = propertyAddress(property);
  // The phone's back swipe / back button closes the map first, not the page under it.
  useSubpage("Back", onClose, { overlay: true });

  /* ---- the shape being drawn or edited ---- */
  const syncFromActive = () => {
    const shape = activeRef.current;
    if (!shape?.getPath()) return;
    const arr = shape.getPath().getArray().map((p: any) => [p.lat(), p.lng()] as LatLng);
    setEditing((e) => (e ? { ...e, path: arr } : e));
  };
  const makeActive = (kind: MeasureKind, path: LatLng[], color: string) => {
    const google = gRef.current,
      map = mapRef.current;
    activeRef.current?.setMap(null);
    const opts = { map, editable: true, strokeColor: color, strokeWeight: 3, zIndex: 5 };
    // Our own list of corners. A polygon made from an empty list has no
    // path at all in Google Maps, so new areas couldn't take any corners.
    const mvc = new google.maps.MVCArray(path.map(([lat, lng]) => new google.maps.LatLng(lat, lng)));
    const shape =
      kind === "area"
        ? new google.maps.Polygon({ ...opts, paths: new google.maps.MVCArray([mvc]), fillColor: color, fillOpacity: 0.3 })
        : new google.maps.Polyline({ ...opts, path: mvc, strokeWeight: 5 });
    ["insert_at", "set_at", "remove_at"].forEach((ev) => mvc.addListener(ev, syncFromActive));
    shape.addListener("click", (e: any) => {
      if (modeRef.current !== "drawing") return;
      // Tapping the first corner again closes the area.
      if (kind === "area" && e.vertex === 0 && mvc.getLength() >= 3) return finishRef.current();
      // Taps on the shape itself still add corners.
      if (e.vertex == null && e.edge == null) addPoint(e.latLng);
    });
    activeRef.current = shape;
  };
  const dropActive = () => {
    activeRef.current?.setMap(null);
    activeRef.current = null;
  };
  function addPoint(latLng: any) {
    if (modeRef.current !== "drawing" || !activeRef.current || !latLng) return;
    activeRef.current.getPath().push(latLng);
  }

  const startDrawing = (kind: MeasureKind) => {
    if (status !== "ready") return;
    const color = colorFor(list.length);
    setEditing({ id: null, kind, label: typesFor(setup.types, kind)[0] || (kind === "area" ? "Area" : "Line"), path: [], isNew: true });
    setMode("drawing");
    setSheetOpen(true);
    makeActive(kind, [], color);
  };
  const undoPoint = () => {
    const path = activeRef.current?.getPath();
    if (path?.getLength()) path.pop();
  };
  const finishDrawing = () => {
    if (!editing) return;
    const need = editing.kind === "area" ? 3 : 2;
    if (editing.path.length < need) return showToast(editing.kind === "area" ? "Tap at least 3 corners." : "Tap at least 2 points.");
    setMode("editing");
  };
  const finishRef = useRef(finishDrawing);
  useEffect(() => {
    finishRef.current = finishDrawing;
  });
  const select = (m: Measurement) => {
    const index = list.findIndex((x) => x.id === m.id);
    setEditing({ id: m.id, kind: m.kind, label: m.label, path: m.path, isNew: false });
    setMode("editing");
    setSheetOpen(true);
    makeActive(m.kind, m.path, colorFor(index));
    fitTo(m.path);
  };
  const cancel = () => {
    dropActive();
    setEditing(null);
    setMode("idle");
  };
  const fitTo = (path: LatLng[]) => {
    const google = gRef.current,
      map = mapRef.current;
    if (!google || !map || !path.length) return;
    const b = new google.maps.LatLngBounds();
    path.forEach(([lat, lng]) => b.extend({ lat, lng }));
    map.fitBounds(b, 60);
    if (map.getZoom() > 21) map.setZoom(21);
  };

  // Stop the page behind from scrolling while the map is open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && modeRef.current === "idle" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  // Load Google, find the house, make the map.
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const google = await loadGoogleMaps(apiKey);
        if (!live || !mapEl.current) return;
        gRef.current = google;
        let center: any = null;
        const lat = Number(property.latitude),
          lng = Number(property.longitude);
        if (property.latitude != null && Number.isFinite(lat) && Number.isFinite(lng)) center = { lat, lng };
        else if (list[0]?.path?.[0]) center = { lat: list[0].path[0][0], lng: list[0].path[0][1] };
        if (!center) {
          const found: any = await new google.maps.Geocoder().geocode({ address }).catch((e: any) => ({ error: e }));
          const loc = found?.results?.[0]?.geometry?.location;
          if (!loc) throw new Error(found?.error?.code === "REQUEST_DENIED" ? "Google refused the address lookup. Turn on Geocoding API for the maps key." : `Couldn't find ${address} on the map.`);
          center = { lat: loc.lat(), lng: loc.lng() };
          onPropertyLocated(center.lat, center.lng);
          // Save the spot so the next open skips the lookup (ignored before the SQL is run).
          db.from("properties").update({ latitude: center.lat, longitude: center.lng }).eq("id", property.id).then(({ error: e }) => e && console.warn("House spot not saved:", e.message));
        }
        if (!live || !mapEl.current) return;
        const map = new google.maps.Map(mapEl.current, {
          center,
          zoom: 20,
          maxZoom: 22,
          mapTypeId: "satellite",
          tilt: 0,
          heading: 0,
          disableDefaultUI: true,
          zoomControl: true,
          gestureHandling: "greedy",
          clickableIcons: false,
          keyboardShortcuts: false,
        });
        mapRef.current = map;
        map.addListener("click", (e: any) => addPoint(e.latLng));
        setStatus("ready");
      } catch (e: any) {
        if (!live) return;
        setError(e?.message || String(e));
        setStatus("error");
      }
    })();
    return () => {
      live = false;
    };
    // The map is made once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- drawing the saved shapes ---- */
  const clearShapes = () => {
    shapesRef.current.forEach((s) => s.setMap(null));
    shapesRef.current.clear();
    labelsRef.current.forEach((l) => l.setMap(null));
    labelsRef.current = [];
  };
  const drawSaved = useCallback(() => {
    const google = gRef.current,
      map = mapRef.current;
    if (!google || !map) return;
    clearShapes();
    list.forEach((m, i) => {
      if (editing?.id === m.id) return; // shown as the active shape instead
      const color = colorFor(i);
      const path = m.path.map(([lat, lng]) => ({ lat, lng }));
      const shape =
        m.kind === "area"
          ? new google.maps.Polygon({ map, paths: path, strokeColor: color, strokeWeight: 3, fillColor: color, fillOpacity: 0.28, clickable: true, zIndex: 1 })
          : new google.maps.Polyline({ map, path, strokeColor: color, strokeWeight: 5, clickable: true, zIndex: 1 });
      shape.addListener("click", (e: any) => {
        if (modeRef.current === "drawing") return addPoint(e.latLng);
        if (modeRef.current === "idle") select(m);
      });
      shapesRef.current.set(m.id, shape);
      labelsRef.current.push(makeLabel(google, map, m.path, `${m.label} · ${measurementValue(m)}`, color));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, editing?.id]);
  useEffect(() => {
    if (status === "ready") drawSaved();
  }, [status, drawSaved]);
  useEffect(() => () => clearShapes(), []);

  const save = async () => {
    if (!editing || busy) return;
    const label = editing.label.trim() || (editing.kind === "area" ? "Area" : "Line");
    const nums = measure(editing.kind, editing.path);
    const row = { label, kind: editing.kind, path: editing.path, ...nums };
    setBusy(true);
    const res = editing.id
      ? await db.from("property_measurements").update(row).eq("id", editing.id).select("*").single()
      : await db.from("property_measurements").insert({ ...row, organization_id: organizationId, property_id: property.id }).select("*").single();
    setBusy(false);
    if (res.error) return showToast(missingTable(res.error) ? NEEDS_MEASURE_SQL : `Measurement not saved: ${res.error.message}`);
    const saved = { ...(res.data as any), path: editing.path } as Measurement;
    setList((l) => (editing.id ? l.map((x) => (x.id === saved.id ? saved : x)) : [...l, saved]));
    dropActive();
    setEditing(null);
    setMode("idle");
    showToast(`${label} saved: ${measurementValue(saved)}.`);
  };
  const remove = async () => {
    if (!editing?.id || busy) return cancel();
    setBusy(true);
    const { error: e } = await db.from("property_measurements").delete().eq("id", editing.id);
    setBusy(false);
    if (e) return showToast(`Not deleted: ${e.message}`);
    const id = editing.id;
    setList((l) => l.filter((x) => x.id !== id));
    dropActive();
    setEditing(null);
    setMode("idle");
  };
  const recenter = () => {
    const map = mapRef.current;
    if (!map) return;
    const lat = Number(property.latitude),
      lng = Number(property.longitude);
    if (property.latitude != null && Number.isFinite(lat)) {
      map.setCenter({ lat, lng });
      map.setZoom(20);
    } else if (list.length) fitTo(list.flatMap((m) => m.path));
  };

  const live = editing ? measure(editing.kind, editing.path) : null;
  const liveText = editing && live ? measurementValue({ kind: editing.kind, ...live }) : "";
  const totals = measurementTotals(list);
  const names = typesFor(setup.types, editing?.kind || "area");
  const typedName = editing?.label.trim() || "";
  const isNewName = Boolean(typedName) && !names.some((n) => n.toLowerCase() === typedName.toLowerCase());
  const suggested = editing && live ? suggestionsFor({ label: typedName, kind: editing.kind, ...live }, setup.types, setup.catalog) : [];
  const saveName = async () => {
    if (!editing || !typedName) return;
    const problem = await setup.addType({ name: typedName, kind: editing.kind });
    showToast(problem || `${typedName} added to your measuring list.`);
  };

  return createPortal(
    <div className="pm-tool" role="dialog" aria-modal="true" aria-label={`Measure ${address}`}>
      <header className="pm-tool-bar">
        <button type="button" className="pm-round" aria-label="Close map" onClick={() => (mode === "idle" ? onClose() : cancel())}>
          <Icon name={mode === "idle" ? "close" : "back"} size={18} />
        </button>
        <div className="pm-tool-title">
          <b>{mode === "drawing" ? (editing?.kind === "area" ? "Tap each corner" : "Tap along the line") : mode === "editing" ? (editing?.isNew ? "Name it and save" : "Edit measurement") : "Measure"}</b>
          <small>{address}</small>
        </div>
        {mode === "idle" ? (
          <button type="button" className="pm-round" aria-label="Back to the house" onClick={recenter}>
            <Icon name="home" size={18} />
          </button>
        ) : (
          <span className="pm-live" aria-live="polite">
            {liveText}
          </span>
        )}
      </header>

      <div className="pm-map" ref={mapEl} />
      {status === "loading" && <div className="pm-map-msg">Loading satellite view…</div>}
      {status === "error" && (
        <div className="pm-map-msg is-error">
          <b>The map couldn&apos;t open.</b>
          <span>{error}</span>
          <button type="button" className="ds-btn ds-btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      )}

      <section className={`pm-sheet ${sheetOpen ? "" : "is-closed"}`}>
        {mode === "idle" && (
          <button type="button" className="pm-sheet-handle" aria-label={sheetOpen ? "Hide list" : "Show list"} onClick={() => setSheetOpen((o) => !o)}>
            <span />
          </button>
        )}
        {mode === "drawing" && editing && (
          <>
            <p className="pm-hint">
              {editing.kind === "area"
                ? editing.path.length < 3
                  ? `Tap the corners of the ${editing.label.toLowerCase()} on the map. Pinch to zoom in close.`
                  : "Keep tapping corners or drag a dot to fix one. Tap the first corner again, or Finish, to close the shape."
                : editing.path.length < 2
                  ? "Tap the start, then each bend, then the end."
                  : "Keep tapping, or drag a dot to fix it. Tap Done when it's traced."}
            </p>
            <div className="pm-actions">
              <button type="button" className="ds-btn" onClick={undoPoint} disabled={!editing.path.length}>
                Undo
              </button>
              <button type="button" className="ds-btn ds-btn-ghost" onClick={cancel}>
                Cancel
              </button>
              <button type="button" className="ds-btn ds-btn-primary" onClick={finishDrawing} disabled={editing.path.length < (editing.kind === "area" ? 3 : 2)}>
                {editing.kind === "area" ? "Finish area" : "Finish line"}
              </button>
            </div>
          </>
        )}
        {mode === "editing" && editing && (
          <>
            <div className="pm-name-chips" role="group" aria-label="Name">
              {names.map((n) => (
                <button type="button" key={n} className={editing.label === n ? "active" : ""} onClick={() => setEditing({ ...editing, label: n })}>
                  {n}
                </button>
              ))}
            </div>
            <label className="ds-field pm-name">
              Name
              <input value={editing.label} maxLength={60} onChange={(e) => setEditing({ ...editing, label: e.target.value })} placeholder="e.g. Back patio" />
            </label>
            {isNewName && (
              <button type="button" className="ds-btn ds-btn-sm pm-save-name" onClick={saveName}>
                <Icon name="plus" size={13} /> Save &ldquo;{typedName}&rdquo; to my list
              </button>
            )}
            <p className="pm-result">
              <b>{liveText}</b>
              {editing.kind === "area" && live?.linear_feet ? <small>{Math.round(live.linear_feet).toLocaleString("en-US")} ft around the edge</small> : null}
              {suggested.map((sg) => (
                <small key={sg.service.id} className="pm-suggested">
                  Suggested: {sg.service.name} <b>{cents(sg.cents)}</b>
                  {sg.minimumApplied ? " (minimum charge)" : ""}
                </small>
              ))}
              <small>Drag a corner dot to adjust it. Drag a small middle dot to add a corner.</small>
            </p>
            <div className="pm-actions">
              <button type="button" className="ds-btn ds-btn-ghost ds-tone-bad" onClick={remove} disabled={busy}>
                {editing.isNew ? "Discard" : "Delete"}
              </button>
              <button type="button" className="ds-btn ds-btn-primary" onClick={save} disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </>
        )}
        {mode === "idle" && sheetOpen && (
          <>
            {list.length ? (
              <>
                <ul className="pm-list">
                  {list.map((m, i) => (
                    <li key={m.id}>
                      <button type="button" onClick={() => select(m)}>
                        <span className="pm-dot" style={{ background: colorFor(i) }} />
                        <b>{m.label}</b>
                        <span>{measurementValue(m)}</span>
                        <Icon name="chevron" size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
                {list.length > 1 && (
                  <p className="pm-total">
                    {totals.squareFeet ? <span>Areas: <b>{Math.round(totals.squareFeet).toLocaleString("en-US")} sq ft</b></span> : null}
                    {totals.linearFeet ? <span>Lines: <b>{Math.round(totals.linearFeet).toLocaleString("en-US")} ft</b></span> : null}
                  </p>
                )}
              </>
            ) : (
              <p className="pm-hint">Measure the driveway, patio, house or anything else. Everything saves to their profile.</p>
            )}
            <div className="pm-actions">
              <button type="button" className="ds-btn ds-btn-primary" onClick={() => startDrawing("area")} disabled={status !== "ready"}>
                <Icon name="plus" size={14} /> Area (sq ft)
              </button>
              <button type="button" className="ds-btn" onClick={() => startDrawing("line")} disabled={status !== "ready"}>
                <Icon name="plus" size={14} /> Line (ft)
              </button>
              <button type="button" className="ds-btn ds-btn-ghost" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        )}
      </section>
    </div>,
    // Inside the app shell so the app's button and field styles apply.
    document.querySelector(".app-shell") || document.body,
  );
}

/** A small name tag in the middle of a shape. */
function makeLabel(google: any, map: any, path: LatLng[], text: string, color: string) {
  class Tag extends google.maps.OverlayView {
    div: HTMLDivElement | null = null;
    onAdd() {
      const d = document.createElement("div");
      d.className = "pm-map-tag";
      d.style.borderColor = color;
      d.textContent = text;
      this.div = d;
      this.getPanes().overlayLayer.appendChild(d);
    }
    draw() {
      if (!this.div) return;
      const lat = path.reduce((s, p) => s + p[0], 0) / path.length;
      const lng = path.reduce((s, p) => s + p[1], 0) / path.length;
      const pt = this.getProjection().fromLatLngToDivPixel(new google.maps.LatLng(lat, lng));
      if (pt) {
        this.div.style.left = `${pt.x}px`;
        this.div.style.top = `${pt.y}px`;
      }
    }
    onRemove() {
      this.div?.remove();
      this.div = null;
    }
  }
  const tag = new Tag();
  tag.setMap(map);
  return tag;
}
