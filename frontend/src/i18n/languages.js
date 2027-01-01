import config from "../../../shared/languages.json" with { type: "json" };

export const { defaultLanguage, languages } = config;
export const languageCodes = Object.keys(languages);
export function nextLanguage(current) {
  return languageCodes[
    (languageCodes.indexOf(current) + 1) % languageCodes.length
  ];
}
export function languageQuery(language) {
  return language === defaultLanguage
    ? ""
    : "?lang=" + encodeURIComponent(language);
}
