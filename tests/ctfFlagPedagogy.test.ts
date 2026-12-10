import {describe,it,expect} from "vitest";
import {flagFormattingReview} from "../src/ctfFlagPedagogy";
describe("instructor-only flag formatting review",()=>{
 const expected="FLAG{rastro_123abc}";
 it("marks exact values without changing submission status",()=>expect(flagFormattingReview(expected,expected)).toBe("exact"));
 it("marks a missing wrapper and extra quotes as formatting only",()=>{
  expect(flagFormattingReview(expected,' "rastro_123abc" ')).toBe("format_only");
  expect(flagFormattingReview(expected,'flag ( rastro_123abc )')).toBe("format_only");
 });
 it("does not excuse a different secret or guessed IP",()=>{
  expect(flagFormattingReview(expected,"FLAG{rastro_123abd}")).toBe("different");
  expect(flagFormattingReview("FLAG{100.24.40.2}","FLAG{100.24.40.3}")).toBe("different");
 });
 it("never infers an old submitted value",()=>expect(flagFormattingReview(expected,null)).toBe("unavailable"));
});
