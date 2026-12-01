import { describe, expect, it } from "vitest";
import { nameWords, sameCustomer } from "../../src/shared/customer-match";

describe("matching a customer to the machine list's customer names", () => {
  it("ignores company endings, case and punctuation", () => {
    expect(nameWords("The Unilever Co., Inc. (USA)")).toEqual(["unilever"]);
    expect(sameCustomer("Unilever", "Unilever USA")).toBe(true);
    expect(sameCustomer("KIK Custom Products Inc.", "KIK custom products")).toBe(true);
    expect(sameCustomer("Procter & Gamble", "Procter and Gamble - Lima")).toBe(true);
  });
  it("needs every word of the shorter name, as whole words", () => {
    expect(sameCustomer("Sun Products", "Sunny Products")).toBe(false);
    expect(sameCustomer("Henkel Dial", "Henkel")).toBe(true);
    expect(sameCustomer("Colgate", "Unilever")).toBe(false);
    expect(sameCustomer("Inc", "Unilever Inc")).toBe(false);
    expect(sameCustomer("", "Unilever")).toBe(false);
    expect(sameCustomer("A", "A Foods")).toBe(false);
    expect(sameCustomer("X&Y", "X&Y Iowa Line 20")).toBe(true);
    expect(sameCustomer("X & Y", "X&Y-NC")).toBe(true);
    expect(sameCustomer("Unknown", "unknown")).toBe(false);
    expect(sameCustomer("L'Example", "LEXAMPLE KY Line 53")).toBe(true);
  });
});
