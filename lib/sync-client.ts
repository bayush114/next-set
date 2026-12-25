import { acknowledge, readCache, receive, type Cache } from "./local";
import { canonicalRecord, validRecord, type RecordEntry } from "./model";

const switched =
  "Account changed. Reload before syncing. Your local data is safe.";
const invalid = "Cloud response could not be verified.";
const batchLimit = 1024 * 1024;

// An imported backup can exceed the request limit even with fewer than 50 records.
export function uploadBatch(cache: Cache) {
  const pending = new Set(cache.pending.slice(0, 50));
  const records: RecordEntry[] = [];
  const encoder = new TextEncoder();
  let bytes = encoder.encode('{"records":[]}').length;
  for (const record of cache.records) {
    if (!pending.has(record.id)) continue;
    const clean = canonicalRecord(record);
    bytes +=
      encoder.encode(JSON.stringify(clean)).length + (records.length ? 1 : 0);
    if (bytes > batchLimit) break;
    records.push(clean);
  }
  if (!records.length)
    throw Error(
      "Cannot upload queued records. Export a backup before retrying.",
    );
  return records;
}

export async function syncAccount(key: string, update: (cache: Cache) => void) {
  const auth = await fetch("/api/account", {
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!auth.ok) throw Error("Sign in again to sync.");
  if (((await auth.json()) as { id: unknown }).id !== key)
    throw Error(switched);

  async function request(path: string, body?: string) {
    const result = await fetch("/api/sync" + path, {
      method: body ? "POST" : "GET",
      body,
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "X-Next-Set-Owner": encodeURIComponent(key),
      },
      signal: AbortSignal.timeout(15000),
    });
    if (result.status === 409) throw Error(switched);
    if (result.status === 401) throw Error("Sign in again to sync.");
    if (!result.ok) throw Error("Cloud sync paused. Local records are safe.");
    return (await result.json()) as Record<string, unknown>;
  }

  let cache = await readCache(key);
  while (cache.pending.length) {
    const records = uploadBatch(cache);
    const { ack } = await request("", JSON.stringify({ records }));
    if (
      !Array.isArray(ack) ||
      ack.length !== records.length ||
      !records.every((r) => ack.includes(r.id))
    )
      throw Error(invalid);
    cache = await acknowledge(key, ack);
    update(cache);
  }

  for (;;) {
    const { records, cursor, more } = await request("?cursor=" + cache.cursor);
    if (
      !Array.isArray(records) ||
      !records.every(validRecord) ||
      typeof cursor !== "number" ||
      !Number.isSafeInteger(cursor) ||
      cursor < cache.cursor ||
      typeof more !== "boolean" ||
      ((more || records.length) && cursor === cache.cursor)
    )
      throw Error(invalid);
    cache = await receive(key, records, cursor);
    update(cache);
    if (!more) return cache;
  }
}
