// M3-10 (`.kiro/specs/accessibility-i18n/` R3): `lang` on address values only where the script shows it.
import { describe, expect, it } from "vitest";
import { langOf } from "../src/components/review/model";

describe("langOf", () => {
  it("names the language when the country's script is in the text", () => {
    expect(langOf("JP", "東京都千代田区丸の内1-1")).toBe("ja");
    expect(langOf("SA", "شارع الملك فهد")).toBe("ar");
    expect(langOf("IN", "मुंबई")).toBe("hi");
    expect(langOf("RU", "ул. Тверская, 1")).toBe("ru");
    expect(langOf("UA", "вул. Хрещатик, 1")).toBe("uk");
  });
  it("omits it for a romanised value, an unknown country or no country", () => {
    expect(langOf("JP", "1-1 Marunouchi, Chiyoda-ku")).toBeUndefined();
    expect(langOf("IN", "12 MG Road, Bengaluru")).toBeUndefined();
    expect(langOf("DE", "Hauptstraße 5")).toBeUndefined();
    expect(langOf(null, "東京")).toBeUndefined();
  });
  it("keeps the CJK default when no text is known yet", () => {
    expect(langOf("JP")).toBe("ja");
    expect(langOf("SA")).toBeUndefined();
  });
});
