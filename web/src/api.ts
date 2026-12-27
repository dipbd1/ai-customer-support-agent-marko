import { useCallback, useEffect, useState } from "react";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T = any>(method: "GET" | "POST", path: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? extraHeaders : { "content-type": "application/json", ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data.error ?? "The server did not answer. Try again.");
  return data;
}

/** Loads a list and keeps it fresh, so an approver sees what a colleague just decided. */
export function useList<T>(path: string, everyMs = 5_000) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setRows(await api<T[]>("GET", path));
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) window.dispatchEvent(new Event("logged-out"));
      setError((e as Error).message);
    }
  }, [path]);
  useEffect(() => {
    void reload();
    const timer = setInterval(reload, everyMs);
    return () => clearInterval(timer);
  }, [reload, everyMs]);
  return { rows, error, reload };
}

const BRANDS: Record<string, string> = { aurora: "Aurora", bytekart: "ByteKart", greenleaf: "GreenLeaf" };
export const brandName = (id: string) => BRANDS[id] ?? id;
export const money = (amount: number) => `BDT ${amount.toLocaleString("en-US")}`;
export const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
/** delivery_date_unknown -> Delivery date unknown */
export const plain = (code: string) => {
  const words = code.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
