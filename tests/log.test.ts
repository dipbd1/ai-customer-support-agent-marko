import { expect, test } from "vitest";
import { errorText } from "../src/log.ts";

test("a database error is logged without the customer's data", () => {
  const error = new Error("Failed query: insert ...\nparams: +8801711000001", { cause: new Error("connection lost") });
  expect(errorText(error)).toBe("connection lost");
  expect(errorText(new Error("Failed query: x\nparams: +8801711000001"))).toBe("database query failed");
});
