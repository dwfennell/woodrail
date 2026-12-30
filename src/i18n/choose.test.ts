import { describe, expect, it } from "vitest";
import { keepMarks } from "./choose";

describe("keepMarks", () => {
  it("keeps French marks and percent signs on their words' line, and nothing else", () => {
    expect(keepMarks("Touche « Montrer » : c'est 20 % ! Et {n} : {what} ?")).toBe("Touche «\u00a0Montrer\u00a0»\u00a0: c'est 20\u00a0%\u00a0! Et {n}\u00a0: {what}\u00a0?");
    expect(keepMarks("Ein Zug, zwei Wagen: los!")).toBe("Ein Zug, zwei Wagen: los!");
  });
});
