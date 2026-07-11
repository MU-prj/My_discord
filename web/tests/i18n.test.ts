import { describe, it, expect } from "vitest";
import { dictionaries, LANGS } from "../src/i18n";

describe("i18n", () => {
  const reference = Object.keys(dictionaries.it).sort();

  it("copre le 4 lingue previste", () => {
    expect(LANGS.map((l) => l.code).sort()).toEqual(["en", "es", "fr", "it"]);
  });

  it.each(Object.keys(dictionaries))("il dizionario %s ha le stesse chiavi dell'italiano", (lang) => {
    const keys = Object.keys(dictionaries[lang as keyof typeof dictionaries]).sort();
    expect(keys).toEqual(reference);
  });

  it("nessuna stringa è vuota", () => {
    for (const [lang, dict] of Object.entries(dictionaries)) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value.trim(), `${lang}.${key}`).not.toBe("");
      }
    }
  });

  it("i placeholder {var} coincidono tra le lingue", () => {
    const placeholdersOf = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
    for (const key of reference) {
      const expected = placeholdersOf(dictionaries.it[key as keyof typeof dictionaries.it]);
      for (const lang of ["en", "fr", "es"] as const) {
        expect(
          placeholdersOf(dictionaries[lang][key as keyof (typeof dictionaries)[typeof lang]]),
          `${lang}.${key}`
        ).toBe(expected);
      }
    }
  });
});
