/** Language packs of TinyASR: the file on Hugging Face, then the languages in it. */
const PACKS: Record<string, string> = {
  'en-es-it-pt': 'en es it pt',
  'en-ru-uk': 'ru uk',
  'fr-de': 'fr de',
  vi: 'vi',
  zh: 'zh',
  yue: 'yue',
  ja: 'ja',
  ko: 'ko',
  'id-ms': 'id ms',
  'th-lo': 'th lo',
  'en-km': 'km',
  my: 'my',
  'hi-mr-ur': 'hi mr ur',
  bn: 'bn',
  'gu-bn-pa-si-or-as': 'gu pa si or as',
  'ta-te-kn-ml': 'ta te kn ml',
  ar: 'ar',
  fa: 'fa',
  he: 'he',
  'tr-az': 'tr az',
  'nl-sv-no-da-is-af': 'nl sv nb nn da is af',
  'pl-cs-sk': 'pl cs sk',
  'hu-fi-et': 'hu fi et',
  'ro-sq': 'ro sq',
  'lt-lv': 'lt lv',
  'bg-sr-hr-bs-sl-mk': 'bg sr hr bs sl mk',
  el: 'el',
  be: 'be',
  'ka-hy': 'ka hy',
  'kk-ky': 'kk ky',
  'tt-ba': 'tt ba',
  mn: 'mn',
  tg: 'tg',
  tk: 'tk',
  uz: 'uz',
  am: 'am',
};

const names = new Intl.DisplayNames(['en'], { type: 'language' });

export interface Language {
  code: string;
  name: string;
  pack: string;
}

export const LANGUAGES: Language[] = Object.entries(PACKS)
  .flatMap(([pack, codes]) => codes.split(' ').map((code) => ({ code, pack, name: names.of(code) ?? code })))
  .sort((a, b) => a.name.localeCompare(b.name));

export const findLanguage = (code: string) => LANGUAGES.find((l) => l.code === code);
