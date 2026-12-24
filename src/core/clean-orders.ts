import { normalisePhone } from "./phone.ts";
import type { DataIssue, Order, OrderStatus, Payment } from "./types.ts";

export interface RawOrderRow {
  /** Line number in the file; the header is line 1. */
  line: number;
  order_id: string;
  tenant: string;
  phone: string;
  item: string;
  qty: string;
  total_bdt: string;
  order_date: string;
  status: string;
  payment: string;
}

export type IssueResult = "fixed" | "rejected" | "undecided";

export interface ImportIssue {
  line: number;
  brand: string;
  orderId: string;
  field: string;
  result: IssueResult;
  before: string;
  after: string | null;
  note: string;
}

export interface CleanResult {
  orders: (Order & { sourceLine: number })[];
  issues: ImportIssue[];
}

const STATUSES: readonly string[] = ["placed", "packed", "shipped", "delivered", "cancelled"];
const PAYMENTS = new Map<string, Payment>([
  ["bkash", "bKash"],
  ["card", "card"],
  ["cod", "COD"],
]);
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Slash dates are read as day/month/year. Returns null for a date that does not exist. */
export function parseOrderDate(raw: string): string | null {
  const text = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const named = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(text);
  let year: number, month: number, day: number;
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (slash) [year, month, day] = [Number(slash[3]), Number(slash[2]), Number(slash[1])];
  else if (named)
    [year, month, day] = [Number(named[3]), MONTHS.indexOf(named[2]!.toLowerCase()) + 1, Number(named[1])];
  else return null;

  // Date rolls 31 November over to 1 December, so compare it with what was asked for.
  const date = new Date(Date.UTC(year, month - 1, day));
  const exists =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return exists ? date.toISOString().slice(0, 10) : null;
}

/**
 * Turns export rows into orders plus a list of everything that was changed,
 * refused or left open. A value is never guessed: it becomes null, the order is
 * still loaded, and `dataIssues` stops automatic actions on it.
 */
export function cleanOrders(rows: RawOrderRow[], brands: readonly string[]): CleanResult {
  const orders = new Map<string, Order & { sourceLine: number }>();
  const issues: ImportIssue[] = [];

  for (const row of rows) {
    const brand = row.tenant.trim().toLowerCase();
    const orderId = row.order_id.trim().toUpperCase();
    const report = (field: string, result: IssueResult, before: string, after: string | null, note: string) =>
      issues.push({ line: row.line, brand, orderId, field, result, before, after, note });

    // Without a brand, an ID and a phone nobody could ever look the order up safely.
    const phone = normalisePhone(row.phone);
    if (!brands.includes(brand) || !/^ORD-\d+$/.test(orderId) || !phone) {
      report("row", "rejected", JSON.stringify(row), null, "Unknown brand, order ID or phone. Row not loaded.");
      continue;
    }

    const rowIssues: ImportIssue[] = [];
    const note = (field: string, result: IssueResult, before: string, after: string | null, text: string) =>
      rowIssues.push({ line: row.line, brand, orderId, field, result, before, after, note: text });
    const dataIssues: DataIssue[] = [];

    if (phone !== row.phone) note("phone", "fixed", row.phone, phone, "Phone written in the +880 form.");

    const orderDate = parseOrderDate(row.order_date);
    if (!orderDate) {
      dataIssues.push("date_invalid");
      note("order_date", "rejected", row.order_date, null, "Not a real date. Left empty; actions go to a person.");
    } else if (orderDate !== row.order_date) {
      note("order_date", "fixed", row.order_date, orderDate, "Date written as YYYY-MM-DD; slash dates read as day/month.");
    }

    const total = /^\d+$/.test(row.total_bdt.trim()) ? Number(row.total_bdt) : null;
    if (total === null || total === 0) {
      dataIssues.push("total_invalid");
      note("total_bdt", "rejected", row.total_bdt, null, "Not a valid amount. Left empty; actions go to a person.");
    }

    const statusText = row.status.trim().toLowerCase();
    const status = STATUSES.includes(statusText) ? (statusText as OrderStatus) : null;
    if (!status) {
      dataIssues.push("status_missing");
      note("status", "undecided", row.status, null, "Status is blank or unknown. Left empty; actions go to a person.");
    }

    const payment = PAYMENTS.get(row.payment.trim().toLowerCase());
    const qty = Number(row.qty);
    if (!payment || !Number.isInteger(qty) || qty < 1) {
      report("row", "rejected", JSON.stringify(row), null, "Payment type or quantity is not usable. Row not loaded.");
      continue;
    }

    const order = {
      brand, orderId, phone, item: row.item.trim(), qty,
      totalBdt: total || null, orderDate, status, payment, dataIssues,
      cancelledByAgent: false, sourceLine: row.line,
    };

    const key = `${brand}/${orderId}`;
    const first = orders.get(key);
    if (!first) {
      orders.set(key, order);
      issues.push(...rowIssues);
      continue;
    }
    if (JSON.stringify({ ...first, sourceLine: 0 }) === JSON.stringify({ ...order, sourceLine: 0 })) {
      report("row", "fixed", `line ${row.line}`, `line ${first.sourceLine}`, "Exact duplicate of an earlier row. One copy kept.");
    } else {
      first.dataIssues = [...new Set<DataIssue>([...first.dataIssues, "duplicate_conflict"])];
      report("row", "undecided", JSON.stringify(row), null, `Conflicts with line ${first.sourceLine}. First row kept; actions go to a person.`);
    }
  }
  return { orders: [...orders.values()], issues };
}
