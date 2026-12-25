"use client";
import { useEffect, useRef, useState } from "react";
import {
  type Exercise,
  type RecordEntry,
  validRecord,
  nextExercises,
  suggestion,
  dailyVolume,
} from "../lib/model";
import { type Cache, readCache, addRecords } from "../lib/local";
import { syncAccount } from "../lib/sync-client";
const uid = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
const makeExercise = (name: string): Exercise => ({
  id: uid(),
  name,
  target: 10,
  increment: 5,
  sets: Array.from({ length: 3 }, () => ({ weight: 0, reps: 10, done: false })),
});
const presets: { [key: string]: string[] } = {
  Push: ["Bench press", "Shoulder press", "Triceps extension"],
  Pull: ["Lat pulldown", "Seated row", "Biceps curl"],
  Legs: ["Squat", "Romanian deadlift", "Leg curl"],
};
function Chart({
  points,
  label,
  unit,
}: {
  points: { date: string; value: number }[];
  label: string;
  unit: string;
}) {
  if (!points.length)
    return (
      <p className="empty">
        Your {label.toLowerCase()} will appear after you log some data.
      </p>
    );
  const p = points.slice(-20),
    max = Math.max(...p.map((x) => x.value), 1),
    min = Math.min(...p.map((x) => x.value), 0);
  const coords = p.map(
    (v, i) =>
      `${30 + (i * 540) / Math.max(p.length - 1, 1)},${150 - ((v.value - min) / (max - min || 1)) * 115}`,
  );
  return (
    <>
      <svg
        viewBox="0 0 600 190"
        role="img"
        aria-label={`${label}: ${p.map((x) => `${x.date}: ${x.value} ${unit}`).join(", ")}`}
      >
        <line x1="30" y1="150" x2="570" y2="150" stroke="#425044" />
        <text x="30" y="20" fill="#aebaaa" fontSize="12">
          {max.toLocaleString()} {unit}
        </text>
        <polyline
          points={coords.join(" ")}
          fill="none"
          stroke="#c4ee89"
          strokeWidth="3"
        />
        {coords.map((c, i) => (
          <circle
            key={i}
            cx={c.split(",")[0]}
            cy={c.split(",")[1]}
            r="4"
            fill="#c4ee89"
          />
        ))}
        <text x="30" y="180" fill="#aebaaa" fontSize="12">
          {p[0].date}
        </text>
        <text x="570" y="180" textAnchor="end" fill="#aebaaa" fontSize="12">
          {p.at(-1)!.date}
        </text>
      </svg>
      <details>
        <summary>View values</summary>
        {p.map((x, i) => (
          <p key={i}>
            {x.date}
            <b className="right">
              {x.value.toLocaleString()} {unit}
            </b>
          </p>
        ))}
      </details>
    </>
  );
}
export default function Tracker() {
  const [tab, setTab] = useState("workout"),
    [owner, setOwner] = useState<string | null>(null),
    [account, setAccount] = useState("Checking account…"),
    [cache, setCache] = useState<Cache>({
      records: [],
      pending: [],
      cursor: 0,
    }),
    [draft, setDraft] = useState<Exercise[]>([]),
    [routine, setRoutine] = useState("My workout"),
    [ready, setReady] = useState(false),
    [message, setMessage] = useState(""),
    [status, setStatus] = useState("Connecting…"),
    [online, setOnline] = useState(true),
    [exerciseName, setExerciseName] = useState(""),
    [routineName, setRoutineName] = useState(""),
    [bodyWeight, setBodyWeight] = useState(""),
    [metric, setMetric] = useState("volume"),
    [legacy, setLegacy] = useState(false),
    [offlineReady, setOfflineReady] = useState(false);
  const ownerRef = useRef<string | null>(null),
    syncing = useRef(false),
    finishing = useRef(false),
    fileRef = useRef<HTMLInputElement>(null);
  async function boot() {
    let id: string | null = null,
      name = "Local mode";
    try {
      const r = await fetch("/api/account", {
        cache: "no-store",
        signal: AbortSignal.timeout(6000),
      });
      if (r.status === 401 || r.status === 403) {
        localStorage.removeItem("next-set-last-owner");
        throw Error();
      }
      if (!r.ok) throw Error();
      const a = (await r.json()) as { id: string | null; name?: string };
      id = a.id;
      name = a.name || "Local mode";
      localStorage.setItem("next-set-last-owner", id || "guest");
    } catch {
      id = localStorage.getItem("next-set-last-owner");
      if (id === "guest") id = null;
      name = id ? "Offline · saved account" : "Local mode";
    }
    const key = id || "guest";
    ownerRef.current = key;
    setOwner(key);
    setAccount(name);
    try {
      setCache(await readCache(key));
      const d = JSON.parse(
        localStorage.getItem("next-set-draft:" + key) || "null",
      );
      if (d && Array.isArray(d.exercises)) {
        setDraft(d.exercises);
        setRoutine(d.name || "My workout");
      }
      setLegacy(!!localStorage.getItem("next-set-v1"));
      setReady(true);
      setStatus(id ? "Ready to sync" : "Saved on this device");
    } catch {
      setMessage(
        "Device storage is unavailable. Enable browser storage to log workouts safely.",
      );
    }
  }
  useEffect(() => {
    // Skip the discarded mount when React replays effects during development.
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) {
        setOnline(navigator.onLine);
        void boot();
      }
    });
    const on = () => setOnline(navigator.onLine);
    const checkOwner = (e: StorageEvent) => {
      if (e.key === "next-set-last-owner" && e.newValue !== ownerRef.current)
        window.location.reload();
    };
    window.addEventListener("storage", checkOwner);
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    if ("serviceWorker" in navigator)
      navigator.serviceWorker
        .register("/sw.js")
        .then(() => navigator.serviceWorker.ready)
        .then(async (reg) => {
          const urls = [
            ...performance.getEntriesByType("resource").map((e) => e.name),
            ...Array.from(document.scripts, (s) => s.src),
            ...Array.from(
              document.querySelectorAll<HTMLLinkElement>(
                "link[rel=stylesheet],link[rel=modulepreload]",
              ),
              (l) => l.href,
            ),
          ];
          const channel = new MessageChannel();
          channel.port1.onmessage = (e) => {
            setOfflineReady(e.data?.ready === true);
            channel.port1.close();
          };
          reg.active?.postMessage({ type: "CACHE_ASSETS", urls }, [
            channel.port2,
          ]);
        })
        .catch(() => {});
    return () => {
      mounted = false;
      window.removeEventListener("storage", checkOwner);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);
  useEffect(() => {
    if (!ready || !owner) return;
    try {
      localStorage.setItem(
        "next-set-draft:" + owner,
        JSON.stringify({ name: routine, exercises: draft }),
      );
    } catch {
      queueMicrotask(() =>
        setMessage(
          "Could not save your unfinished workout. Free browser storage before continuing.",
        ),
      );
    }
  }, [draft, routine, owner, ready]);
  const retry = useRef(false);
  async function sync() {
    const key = ownerRef.current;
    if (!key || key === "guest" || !navigator.onLine) return;
    if (syncing.current) {
      retry.current = true;
      return;
    }
    syncing.current = true;
    try {
      do {
        retry.current = false;
        setStatus("Syncing…");
        const latest = await syncAccount(key, (c) => {
          if (ownerRef.current === key) setCache(c);
        });
        if (ownerRef.current !== key) return;
        setStatus(
          latest.pending.length ? "Saved on this device" : "Cloud up to date",
        );
      } while (retry.current && navigator.onLine);
    } catch (e) {
      setStatus(
        e instanceof Error ? e.message : "Sync paused. Retry when connected.",
      );
    } finally {
      syncing.current = false;
    }
  }
  useEffect(() => {
    if (!ready) return;
    const initial = setTimeout(sync, 0);
    const timer = setInterval(sync, 30000);
    const focus = async () => {
      const key = ownerRef.current;
      if (key) setCache(await readCache(key));
      sync();
    };
    window.addEventListener("focus", focus);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [ready, owner, online]);
  async function save(records: RecordEntry[]) {
    if (!owner) return false;
    try {
      const c = await addRecords(owner, records);
      setCache(c);
      setMessage("Saved on this device.");
      sync();
      return true;
    } catch {
      setMessage(
        "Could not save. Your workout is still open—please export a backup.",
      );
      return false;
    }
  }
  function edit(i: number, j: number, field: "weight" | "reps", raw: string) {
    const n = Number(raw);
    if (
      !raw ||
      !Number.isFinite(n) ||
      n < (field === "reps" ? 1 : 0) ||
      n > (field === "reps" ? 100 : 2000) ||
      (field === "reps" && !Number.isInteger(n))
    )
      return;
    setDraft((d) =>
      d.map((e, k) =>
        k === i
          ? {
              ...e,
              sets: e.sets.map((s, l) => (l === j ? { ...s, [field]: n } : s)),
            }
          : e,
      ),
    );
  }
  function start(name: string, exercises: Exercise[], increase = false) {
    if (
      draft.some((e) => e.sets.some((s) => s.done)) &&
      !confirm(
        "Replace this unfinished workout? Completed sets have not been saved to history.",
      )
    )
      return;
    setDraft(nextExercises(exercises, increase));
    setRoutine(name);
    setTab("workout");
    setMessage("Ready. Change only what’s different.");
  }
  async function finish() {
    if (finishing.current) return;
    if (!draft.some((e) => e.sets.some((s) => s.done))) {
      setMessage("Check off at least one completed set first.");
      return;
    }
    const entry: RecordEntry = {
      id: uid(),
      kind: "session",
      date: new Date().toISOString(),
      name: routine,
      exercises: draft,
    };
    if (!validRecord(entry)) {
      setMessage("Check your weights, reps, and exercise names.");
      return;
    }
    finishing.current = true;
    try {
      if (await save([entry])) {
        setDraft(nextExercises(draft));
        setTab("history");
      }
    } finally {
      finishing.current = false;
    }
  }
  async function saveRoutine() {
    const name = routineName.trim() || routine;
    if (!draft.length) {
      setMessage("Add an exercise first.");
      return;
    }
    const entry: RecordEntry = {
      id: uid(),
      kind: "routine",
      date: new Date().toISOString(),
      name,
      exercises: nextExercises(draft),
    };
    if (await save([entry])) {
      setRoutineName("");
      setMessage("Routine saved. You can start it from Routines.");
    }
  }
  async function importLegacy() {
    try {
      const old = JSON.parse(localStorage.getItem("next-set-v1") || "null");
      if (!old) return;
      const records: RecordEntry[] = [];
      async function legacyId(v: unknown) {
        const digest = await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(JSON.stringify(v)),
        );
        return (
          "legacy_" +
          Array.from(new Uint8Array(digest))
            .map((x) => x.toString(16).padStart(2, "0"))
            .join("")
        );
      }
      const normalize = (
        xs: Pick<Exercise, "name" | "sets">[],
        completed: boolean,
      ): Exercise[] =>
        xs.map((e, i) => ({
          id: "legacy-exercise-" + i,
          name: e.name,
          target: 10,
          increment: 5,
          sets: e.sets.map((s) => ({
            weight: s.weight,
            reps: s.reps,
            done: completed || !!s.done,
          })),
        }));
      for (const h of old.history || []) {
        records.push({
          id: await legacyId(h),
          kind: "session",
          date: h.date,
          name: "Imported workout",
          exercises: normalize(h.exercises, true),
        });
      }
      for (const w of old.weights || [])
        records.push({
          id: await legacyId(w),
          kind: "weight",
          date: w.date,
          weight: w.weight,
        });
      if (old.exercises?.length)
        records.push({
          id: await legacyId(old.exercises),
          kind: "routine",
          date: "2026-10-30T00:00:00.000Z",
          name: "Original routine",
          exercises: normalize(old.exercises, false),
        });
      if (!records.every(validRecord)) throw Error();
      if (await save(records)) {
        setLegacy(false);
        setMessage(
          "Earlier workouts imported. The original backup is still on this device.",
        );
      }
    } catch {
      setMessage("Could not import the old data. It has been kept unchanged.");
    }
  }
  function exportData() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            version: 2,
            records: cache.records,
            draft: { name: routine, exercises: draft },
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = "next-set-backup.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function importFile(file?: File) {
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw Error();
      const data = JSON.parse(await file.text());
      if (
        data.version !== 2 ||
        !Array.isArray(data.records) ||
        data.records.length > 10000 ||
        !data.records.every(validRecord)
      )
        throw Error();
      if (await save(data.records))
        setMessage("Backup imported. Existing record IDs were deduplicated.");
    } catch {
      setMessage(
        "This is not a valid Next Set v2 backup. No data was imported.",
      );
    }
    if (fileRef.current) fileRef.current.value = "";
  }
  const sessions = cache.records
      .filter((r) => r.kind === "session")
      .slice()
      .reverse(),
    routines = cache.records
      .filter((r) => r.kind === "routine")
      .slice()
      .reverse();
  const weights = cache.records.filter((r) => r.kind === "weight");
  const names = [
    ...new Set(sessions.flatMap((r) => r.exercises!.map((e) => e.name))),
  ];
  const points =
    metric === "volume"
      ? dailyVolume(cache.records)
      : metric === "body"
        ? weights.map((r) => ({ date: r.date.slice(0, 10), value: r.weight! }))
        : cache.records
            .filter((r) => r.kind === "session")
            .flatMap((r) => {
              const sets = r
                .exercises!.filter((e) => e.name === metric)
                .flatMap((e) => e.sets)
                .filter((s) => s.done);
              return sets.length
                ? [
                    {
                      date: r.date.slice(0, 10),
                      value: Math.max(...sets.map((s) => s.weight)),
                    },
                  ]
                : [];
            });
  return (
    <main>
      <header>
        <button
          className="logo"
          type="button"
          onClick={() => setTab("workout")}
        >
          ◒ <span>NEXT SET</span>
        </button>
        <span className="pill">{online ? "● ONLINE" : "○ OFFLINE"}</span>
      </header>
      <section className="hero">
        <p className="eyebrow">LESS TYPING. MORE LIFTING.</p>
        <h1>
          Show up.
          <br />
          <span>Get stronger.</span>
        </h1>
        <p>Your last workout, ready to go.</p>
      </section>
      <div className="sync">
        <span>
          {!online ? "Offline · changes stay on this device" : status}
          {owner !== "guest" && cache.pending.length > 0
            ? ` · ${cache.pending.length} pending`
            : ""}
        </span>
        <button
          className="text-button"
          onClick={sync}
          disabled={!online || owner === "guest"}
        >
          Sync now ↻
        </button>
      </div>
      <nav aria-label="App sections">
        {["workout", "routines", "history", "progress", "settings"].map((t) => (
          <button
            key={t}
            className={tab === t ? "active" : ""}
            aria-current={tab === t ? "page" : undefined}
            onClick={() => setTab(t)}
          >
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </nav>
      {message && (
        <div role="status" className="notice">
          {message}
          <button aria-label="Dismiss message" onClick={() => setMessage("")}>
            ×
          </button>
        </div>
      )}
      {!ready ? (
        <p>Opening your workout log…</p>
      ) : (
        <>
          {tab === "workout" && (
            <>
              <div className="section-title">
                <h2>{routine}</h2>
                <span>
                  {draft.reduce(
                    (n, e) => n + e.sets.filter((s) => s.done).length,
                    0,
                  )}{" "}
                  sets done
                </span>
              </div>
              {!draft.length && (
                <div className="card empty-card">
                  <span className="large-icon">＋</span>
                  <h2>Make it yours.</h2>
                  <p>
                    Pick a starter routine or add your own exercises. We’ll
                    remember the numbers.
                  </p>
                  <div className="chips">
                    {Object.entries(presets).map(([name, ex]) => (
                      <button
                        key={name}
                        onClick={() => start(name, ex.map(makeExercise))}
                      >
                        {name} ↗
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {draft.map((e, i) => (
                <section className="card" key={e.id}>
                  <div className="section-title">
                    <h2>{e.name}</h2>
                    <button
                      className="text-button"
                      aria-label={"Remove " + e.name}
                      onClick={() => {
                        if (
                          confirm(
                            "Remove this exercise from the current workout?",
                          )
                        )
                          setDraft((d) => d.filter((_, k) => k !== i));
                      }}
                    >
                      ×
                    </button>
                  </div>
                  <div className="set-row labels">
                    <span>SET</span>
                    <span>WEIGHT · LB</span>
                    <span>REPS</span>
                    <span>DONE</span>
                  </div>
                  {e.sets.map((s, j) => (
                    <div
                      className={"set-row " + (s.done ? "completed" : "")}
                      key={j}
                    >
                      <span className="set-index">
                        {String(j + 1).padStart(2, "0")}
                      </span>
                      <input
                        aria-label={`${e.name} set ${j + 1} weight`}
                        type="number"
                        min="0"
                        max="2000"
                        step="0.5"
                        defaultValue={s.weight}
                        key={"w" + s.weight}
                        onBlur={(ev) => {
                          edit(i, j, "weight", ev.target.value);
                          const n = Number(ev.target.value);
                          if (
                            !ev.target.value ||
                            !Number.isFinite(n) ||
                            n < 0 ||
                            n > 2000
                          )
                            ev.target.value = String(s.weight);
                        }}
                      />
                      <input
                        aria-label={`${e.name} set ${j + 1} reps`}
                        type="number"
                        min="1"
                        max="100"
                        defaultValue={s.reps}
                        key={"r" + s.reps}
                        onBlur={(ev) => {
                          edit(i, j, "reps", ev.target.value);
                          const n = Number(ev.target.value);
                          if (
                            !ev.target.value ||
                            !Number.isInteger(n) ||
                            n < 1 ||
                            n > 100
                          )
                            ev.target.value = String(s.reps);
                        }}
                      />
                      <button
                        className={s.done ? "check checked" : "check"}
                        aria-label={`Complete ${e.name} set ${j + 1}`}
                        aria-pressed={s.done}
                        onClick={() =>
                          setDraft((d) =>
                            d.map((x, k) =>
                              k === i
                                ? {
                                    ...x,
                                    sets: x.sets.map((v, l) =>
                                      l === j ? { ...v, done: !v.done } : v,
                                    ),
                                  }
                                : x,
                            ),
                          )
                        }
                      >
                        ✓
                      </button>
                    </div>
                  ))}
                  <div className="card-bottom">
                    <button
                      className="text-button"
                      disabled={e.sets.length >= 30}
                      onClick={() =>
                        setDraft((d) =>
                          d.map((x, k) =>
                            k === i
                              ? {
                                  ...x,
                                  sets: [
                                    ...x.sets,
                                    { ...x.sets.at(-1)!, done: false },
                                  ],
                                }
                              : x,
                          ),
                        )
                      }
                    >
                      + Add set
                    </button>
                    <button
                      className="text-button"
                      disabled={e.sets.length <= 1}
                      onClick={() =>
                        setDraft((d) =>
                          d.map((x, k) =>
                            k === i ? { ...x, sets: x.sets.slice(0, -1) } : x,
                          ),
                        )
                      }
                    >
                      Remove last set
                    </button>
                  </div>
                  <details>
                    <summary>Progression settings</summary>
                    <div className="two-col">
                      <label>
                        Target reps
                        <input
                          type="number"
                          min="1"
                          max="100"
                          value={e.target}
                          onChange={(ev) => {
                            const n = Number(ev.target.value);
                            if (Number.isInteger(n) && n > 0 && n <= 100)
                              setDraft((d) =>
                                d.map((x, k) =>
                                  k === i ? { ...x, target: n } : x,
                                ),
                              );
                          }}
                        />
                      </label>
                      <label>
                        Increase by · lb
                        <input
                          type="number"
                          min="0.5"
                          max="100"
                          step="0.5"
                          value={e.increment}
                          onChange={(ev) => {
                            const n = Number(ev.target.value);
                            if (n > 0 && n <= 100)
                              setDraft((d) =>
                                d.map((x, k) =>
                                  k === i ? { ...x, increment: n } : x,
                                ),
                              );
                          }}
                        />
                      </label>
                    </div>
                  </details>
                </section>
              ))}
              <form
                className="inline-form"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  if (exerciseName.trim()) {
                    setDraft((d) => [...d, makeExercise(exerciseName.trim())]);
                    setExerciseName("");
                  }
                }}
              >
                <input
                  aria-label="Exercise name"
                  placeholder="Add an exercise…"
                  maxLength={80}
                  value={exerciseName}
                  onChange={(ev) => setExerciseName(ev.target.value)}
                  required
                />
                <button disabled={draft.length >= 50}>Add +</button>
              </form>
              {draft.length > 0 && (
                <>
                  <button className="primary wide" onClick={finish}>
                    Finish workout →
                  </button>
                  <div className="inline-form routine-save">
                    <input
                      aria-label="Routine name"
                      placeholder="Save routine as…"
                      maxLength={80}
                      value={routineName}
                      onChange={(ev) => setRoutineName(ev.target.value)}
                    />
                    <button onClick={saveRoutine}>Save routine</button>
                  </div>
                </>
              )}
            </>
          )}
          {tab === "routines" && (
            <>
              <h2>Your routines</h2>
              <p>
                Start a saved template, or pick a starting point and make it
                yours.
              </p>
              <div className="chips">
                {Object.entries(presets).map(([name, ex]) => (
                  <button
                    key={name}
                    onClick={() => start(name, ex.map(makeExercise))}
                  >
                    {name} starter ↗
                  </button>
                ))}
              </div>
              {routines.map((r) => (
                <article className="card" key={r.id}>
                  <h2>{r.name}</h2>
                  <p>{r.exercises!.map((e) => e.name).join(" · ")}</p>
                  <small>Saved {new Date(r.date).toLocaleDateString()}</small>
                  <button
                    className="primary wide"
                    onClick={() => start(r.name!, r.exercises!)}
                  >
                    Start routine →
                  </button>
                </article>
              ))}
              {!routines.length && (
                <p className="empty">
                  Set up a workout and tap Save routine to keep it here.
                </p>
              )}
            </>
          )}
          {tab === "history" && (
            <>
              <h2>
                Your sessions <span className="muted">/ {sessions.length}</span>
              </h2>
              {!sessions.length && (
                <p className="empty">
                  Your completed sessions will appear here.
                </p>
              )}
              {sessions.map((r) => (
                <article className="card" key={r.id}>
                  <small>
                    {new Date(r.date).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </small>
                  <h2>{r.name}</h2>
                  {r.exercises!.map((e) => (
                    <div className="history-exercise" key={e.id}>
                      <b>{e.name}</b>
                      <p>
                        {e.sets
                          .filter((s) => s.done)
                          .map((s) => `${s.weight} lb × ${s.reps}`)
                          .join(" · ") || "No completed sets"}
                      </p>
                      <small className={suggestion(e).increase ? "accent" : ""}>
                        {suggestion(e).reason}
                      </small>
                    </div>
                  ))}
                  <div className="two-col">
                    <button onClick={() => start(r.name!, r.exercises!)}>
                      Repeat workout
                    </button>
                    <button onClick={() => start(r.name!, r.exercises!, true)}>
                      Use suggestions ↗
                    </button>
                  </div>
                </article>
              ))}
            </>
          )}
          {tab === "progress" && (
            <>
              <div className="stats">
                <div>
                  <strong>{sessions.length}</strong>
                  <span>SESSIONS</span>
                </div>
                <div>
                  <strong>
                    {sessions.reduce(
                      (n, r) =>
                        n +
                        r.exercises!.reduce(
                          (m, e) => m + e.sets.filter((s) => s.done).length,
                          0,
                        ),
                      0,
                    )}
                  </strong>
                  <span>SETS LOGGED</span>
                </div>
                <div>
                  <strong>{weights.at(-1)?.weight ?? "—"}</strong>
                  <span>LATEST LB</span>
                </div>
              </div>
              <div className="card">
                <div className="section-title">
                  <h2>Your progress</h2>
                  <select
                    aria-label="Progress metric"
                    value={metric}
                    onChange={(ev) => setMetric(ev.target.value)}
                  >
                    <option value="volume">Training volume</option>
                    <option value="body">Body weight</option>
                    {names.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
                <p>
                  {metric === "volume"
                    ? "Daily completed weight × reps (UTC dates)."
                    : metric === "body"
                      ? "Your optional weigh-ins."
                      : "Heaviest completed set in each session."}
                </p>
                <Chart
                  points={points}
                  label={
                    metric === "volume"
                      ? "Training volume"
                      : metric === "body"
                        ? "Body weight"
                        : metric
                  }
                  unit={metric === "volume" ? "lb·reps" : "lb"}
                />
              </div>
              <form
                className="card"
                onSubmit={async (ev) => {
                  ev.preventDefault();
                  const w = Number(bodyWeight);
                  if (
                    w > 0 &&
                    w <= 1500 &&
                    (await save([
                      {
                        id: uid(),
                        kind: "weight",
                        date: new Date().toISOString(),
                        weight: w,
                      },
                    ]))
                  )
                    setBodyWeight("");
                }}
              >
                <h2>
                  Body weight <small>OPTIONAL</small>
                </h2>
                <div className="inline-form">
                  <input
                    aria-label="Body weight in pounds"
                    type="number"
                    min="1"
                    max="1500"
                    step="0.1"
                    placeholder="Weight in lb"
                    value={bodyWeight}
                    onChange={(ev) => setBodyWeight(ev.target.value)}
                    required
                  />
                  <button>Save</button>
                </div>
              </form>
            </>
          )}
          {tab === "settings" && (
            <>
              <h2>Your account & data</h2>
              <div className="card">
                <h3>{account}</h3>
                <p>
                  {owner === "guest"
                    ? "You are logging locally. Sign in for cloud sync across devices."
                    : "Your cloud history belongs to this account. This browser keeps an offline copy."}
                </p>
                <a
                  className="button-link"
                  target="_top"
                  href="/signin-with-chatgpt?return_to=%2F"
                >
                  {owner === "guest"
                    ? "Sign in with ChatGPT"
                    : "Verify sign-in"}{" "}
                  ↗
                </a>
                {owner !== "guest" && (
                  <a
                    className="button-link"
                    target="_top"
                    href="/signout-with-chatgpt?return_to=%2F"
                    onClick={() =>
                      localStorage.removeItem("next-set-last-owner")
                    }
                  >
                    Sign out
                  </a>
                )}
                <p className="muted">
                  Local-mode records stay separate from your account. Export and
                  import them after signing in to move them.
                </p>
              </div>
              <div className="card">
                <h3>Offline logging</h3>
                <p>
                  {offlineReady
                    ? "Offline shell active."
                    : "Open this app online once, then reload to activate its offline shell."}{" "}
                  Saved sessions queue on this device and sync when the app is
                  open and connected.
                </p>
                <p>
                  On iPhone: open in Safari, then Share → Add to Home Screen.
                  Keep an export before clearing browser data.
                </p>
              </div>
              <div className="card">
                <h3>Backups & migration</h3>
                <div className="two-col">
                  <button onClick={exportData}>Export backup ↓</button>
                  <button onClick={() => fileRef.current?.click()}>
                    Import backup ↑
                  </button>
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(ev) => importFile(ev.target.files?.[0])}
                />
                {legacy && (
                  <button className="wide" onClick={importLegacy}>
                    Import earlier Next Set workouts
                  </button>
                )}
                <p className="muted">
                  Imports merge by record ID. Original v1 data is kept
                  unchanged.
                </p>
              </div>
              <p className="muted">
                Progression suggestions use your target reps and chosen
                increment. Review them before starting; they are optional.
              </p>
            </>
          )}
        </>
      )}
      <footer>
        ◒ NEXT SET <span>Build the habit. Keep the history.</span>
      </footer>
    </main>
  );
}
