/**
 * Writes text out the way it is said: "$5.99" becomes "five dollars and ninety-nine cents".
 * Follows the rules Kitten TTS was trained with (KittenML, Apache-2.0), plus video terms like 4K.
 */
const ONES =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion'];
const ORDINALS: Record<string, string> = {
  one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth',
};

function below1000(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${below1000(n % 100)}` : ''}`;
}

export function cardinal(digits: string | number): string {
  const text = String(digits).replace(/^0+(?=\d)/, '');
  // Nobody says a number this long, so its digits are read out.
  if (text.length > SCALES.length * 3) return [...text].map((d) => ONES[+d]).join(' ');
  let n = Number(text);
  if (n < 1000) return below1000(n);
  const parts: string[] = [];
  const last = n % 1000;
  for (let scale = 0; n; scale++, n = Math.floor(n / 1000)) {
    if (n % 1000) parts.unshift(`${below1000(n % 1000)} ${SCALES[scale]}`.trim());
  }
  if (last && last < 100) return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return parts.join(', ');
}

export function ordinal(digits: string | number): string {
  return cardinal(digits).replace(/[a-z]+$/, (w) => ORDINALS[w] ?? (w.endsWith('y') ? `${w.slice(0, -1)}ieth` : `${w}th`));
}

export function year(y: number): string {
  const low = y % 100;
  if (y < 1100 || y > 2099 || (y >= 2000 && y < 2010)) return cardinal(y);
  return `${below1000(Math.floor(y / 100))} ${low === 0 ? 'hundred' : low < 10 ? `oh-${ONES[low]}` : below1000(low)}`;
}

function decimal(text: string): string {
  const [whole, part] = text.replace(/,/g, '').split('.');
  return cardinal(whole || 0) + (part ? ` point ${[...part].map((d) => ONES[+d]).join(' ')}` : '');
}

const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const UNITS: Record<string, string> = {
  km: 'kilometres', mi: 'miles', cm: 'centimetres', mm: 'millimetres', kg: 'kilograms', lb: 'pounds', lbs: 'pounds',
  oz: 'ounces', ml: 'millilitres', l: 'litres', ft: 'feet', in: 'inches', hr: 'hours', hrs: 'hours', min: 'minutes',
  mins: 'minutes', sec: 'seconds', secs: 'seconds', ms: 'milliseconds', gb: 'gigabytes', mb: 'megabytes',
  kb: 'kilobytes', tb: 'terabytes', hz: 'hertz', khz: 'kilohertz', mhz: 'megahertz', ghz: 'gigahertz',
  kw: 'kilowatts', mph: 'miles per hour', kph: 'kilometres per hour', fps: 'frames per second',
};
const ONE_UNIT: Record<string, string> = { ft: 'foot', in: 'inch', fps: 'frame per second', mph: 'mile per hour', kph: 'kilometre per hour' };
const MAGNITUDES: Record<string, string> = { k: 'thousand', m: 'million', b: 'billion', t: 'trillion' };
const FRACTIONS: Record<string, string> = {
  '1/2': 'a half', '1/3': 'a third', '2/3': 'two thirds', '1/4': 'a quarter', '3/4': 'three quarters', '1/8': 'an eighth',
};
const ABBREVIATIONS: Record<string, string> = {
  mr: 'Mister', mrs: 'Missus', ms: 'Miss', dr: 'Doctor', prof: 'Professor', rev: 'Reverend', hon: 'Honourable',
  ext: 'extension', approx: 'approximately', est: 'estimated', dept: 'department', univ: 'university', fig: 'figure',
  eq: 'equation', ref: 'reference', vol: 'volume', incl: 'including', excl: 'excluding', min: 'minimum', max: 'maximum',
  avg: 'average', mt: 'mount', ft: 'fort', appt: 'appointment', pp: 'pages', jr: 'Junior', sr: 'Senior',
  inc: 'Incorporated', ltd: 'Limited', corp: 'Corporation', mins: 'minutes', hrs: 'hours', wks: 'weeks', yrs: 'years',
  ave: 'Avenue', rd: 'Road', blvd: 'Boulevard',
};
/** Only read as short forms with a capital, since "sat." and "sun." end sentences. */
const DATES: Record<string, string> = {
  Mon: 'Monday', Tue: 'Tuesday', Tues: 'Tuesday', Wed: 'Wednesday', Weds: 'Wednesday', Thu: 'Thursday',
  Thur: 'Thursday', Thurs: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday', Jan: 'January', Feb: 'February',
  Mar: 'March', Apr: 'April', Jun: 'June', Jul: 'July', Aug: 'August', Sep: 'September', Sept: 'September',
  Oct: 'October', Nov: 'November', Dec: 'December',
};
const SYMBOLS: Record<string, string> = {
  '%': 'percent', '&': 'and', '@': 'at', '+': 'plus', '=': 'equals', '×': 'times', '÷': 'divided by',
  '<': 'less than', '>': 'greater than', '~': 'about', '°': 'degrees', '€': 'euros', '£': 'pounds', '¥': 'yen',
  '©': 'copyright', '™': 'trademark', '§': 'section',
};
const ROMANS = '- I II III IV V VI VII VIII IX X XI XII'.split(' ');

const date = (y: string, month: number, day: number, whole: string) =>
  month >= 1 && month <= 12 && day >= 1 && day <= 31 ? `${MONTHS[month - 1]} ${ordinal(day)}, ${year(+y)}` : whole;

/** "3pm." can end both an abbreviation and a sentence. */
const stop = (whole: string, after: string) => (whole.endsWith('.') && /^\s*$|^\s+[A-Z]/.test(after) ? '.' : '');
const half = (h: string) => (h.toLowerCase() === 'a' ? ' AM' : ' PM');

function money(_: string, sign: string, amount: string, scale?: string): string {
  const [unit, small] = { $: ['dollar', 'cent'], '£': ['pound', 'penny'], '€': ['euro', 'cent'] }[sign]!;
  const count = (n: string, name: string) =>
    `${cardinal(n)} ${+n === 1 ? name : name === 'penny' ? 'pence' : `${name}s`}`;
  if (scale) return `${decimal(amount)} ${MAGNITUDES[scale.toLowerCase()]} ${unit}s`;
  const [whole, part] = amount.replace(/,/g, '').split('.');
  const cents = part ? `${part}00`.slice(0, 2) : '0';
  return count(whole, unit) + (+cents ? ` and ${count(cents, small)}` : '');
}

function phone(whole: string): string {
  let digits = whole.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 11) return whole;
  const groups: string[] = [];
  if (digits.length === 11) {
    groups.push(digits[0]);
    digits = digits.slice(1);
  }
  groups.push(digits.slice(0, 3), digits.slice(3, 6), digits.slice(6));
  return groups.filter(Boolean).map((g) => [...g].map((d) => ONES[+d]).join(' ')).join(', ');
}

/** Keeps . , ! ? ; and dashes, which shape how a sentence sounds. */
export function spokenText(text: string): string {
  let s = text
    .replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/—/g, ' - ').replace(/–/g, '-').replace(/™/g, ' trademark ')
    .normalize('NFKC').replace(/⁄/g, '/').replace(/…/g, '...')
    .replace(/https?:\/\/\S+|www\.\S+/g, ' link ')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, ' email address ')
    .replace(/\be\.\s?g\.,?/gi, 'for example,')
    .replace(/\bi\.\s?e\.,?/gi, 'that is,')
    .replace(/\betc\.(\s*$)?/gi, (_, end) => `etcetera${end === undefined ? '' : '.'}`)
    .replace(/\bvs\b\.?/gi, 'versus');
  s = s
    .replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (w, y, m, d) => date(y, +m, +d, w))
    .replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g, (w, m, d, y) =>
      date(y.length === 2 ? `${+y < 50 ? 20 : 19}${y}` : y, +m, +d, w))
    .replace(new RegExp(`\\b(${MONTHS.join('|')})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'gi'), (_, m, d, y) =>
      `${m} ${ordinal(d)}, ${year(+y)}`)
    .replace(/\b(\d{1,2}):(\d{2})(?:\s*([ap])\.?m\b\.?)?/gi, (w, h, m, ap, at: number, all: string) => {
      if (+h > 23 || +m > 59) return w;
      const suffix = ap ? half(ap) : +h === 0 ? ' AM' : '';
      const hour = +h === 0 ? 12 : suffix && +h > 12 ? +h - 12 : +h;
      const minutes = +m === 0 ? (suffix ? '' : " o'clock") : +m < 10 ? ` oh ${cardinal(m)}` : ` ${cardinal(m)}`;
      return cardinal(hour) + minutes + suffix + stop(w, all.slice(at + w.length));
    })
    .replace(/\b(\d{1,2})\s*([ap])\.?m\b\.?/gi, (w, h, ap, at: number, all: string) =>
      +h >= 1 && +h <= 12 ? cardinal(h) + half(ap) + stop(w, all.slice(at + w.length)) : w)
    .replace(/(?:\+?\b1[-.\s]?)?(?:\(\d{3}\)\s?|\b\d{3}[-.\s])\d{3}[-.\s]?\d{4}\b|\b\d{3}-\d{4}\b/g, phone)
    .replace(/([$£€])\s?(\d[\d,]*(?:\.\d+)?)(?:\s?([KMBT])\b)?/gi, money)
    .replace(/\b(\d+)\.(\d+)\.(\d+)\b/g, (_, ...g) => g.slice(0, 3).map(cardinal).join(' point '))
    .replace(/\b\d{1,3}\/\d{1,3}\b/g, (w) => {
      const [a, b] = w.split('/');
      return FRACTIONS[w] ?? (+b ? `${cardinal(a)} ${ordinal(b)}${+a === 1 ? '' : 's'}` : w);
    })
    // Picture sizes: 4K and 1080p.
    .replace(/\b([24568]|12|16)K\b/g, (_, n) => `${cardinal(n)} K`)
    .replace(/\b(\d{3,4})([pi])\b/g, (_, n: string, p: string) =>
      `${+n % 100 ? `${cardinal(+n / 100 | 0)} ${cardinal(+n % 100)}` : cardinal(n)} ${p.toUpperCase()}`)
    .replace(/\b(\d[\d,]*(?:\.\d+)?)\s*([KMBT])\b/g, (_, n, m) => `${decimal(n)} ${MAGNITUDES[m.toLowerCase()]}`)
    .replace(new RegExp(`\\b(\\d[\\d,]*(?:\\.\\d+)?)(\\s?)(${Object.keys(UNITS).sort((a, b) => b.length - a.length).join('|')})\\b`, 'gi'),
      (w, n: string, space: string, unit: string) => {
        const u = unit.toLowerCase();
        // "5 in the morning" is not a length.
        if (space && (u === 'in' || u === 'l')) return w;
        return `${decimal(n)} ${n === '1' ? (ONE_UNIT[u] ?? UNITS[u].replace(/s$/, '')) : UNITS[u]}`;
      })
    .replace(/([-−]?)(\d[\d.]*)\s?°\s?([CF])\b/g, (_, minus, n, c) =>
      `${minus && 'minus '}${decimal(n)} degrees ${c === 'C' ? 'Celsius' : 'Fahrenheit'}`)
    .replace(/\bSt\.\s+(?=[A-Z])/g, 'Saint ')
    .replace(/\bSt\.(?=\s*(?:$|["')]))/g, 'Street.')
    .replace(/\bSt\./g, 'Street')
    .replace(/\bNo(s?)\.\s*(?=\d)/g, 'number$1 ')
    .replace(/\b([A-Z][a-z]{2,4})\./g, (w, d) => DATES[d] ?? w)
    .replace(new RegExp(`\\b(${Object.keys(ABBREVIATIONS).join('|')})\\.(\\s*$)?`, 'gi'), (_, a: string, end) =>
      ABBREVIATIONS[a.toLowerCase()] + (end === undefined ? '' : '.'))
    .replace(/\b(chapter|section|part|volume|book|act|phase|appendix|world war|type|class|figure|table|step|stage)\s+([IVX]{1,4})\b/gi,
      (w, name, n: string) => {
        const value = ROMANS.indexOf(n);
        return value > 0 ? `${name} ${cardinal(value)}` : w;
      })
    .replace(/\b(\d+)(?:st|nd|rd|th)\b/gi, (_, n) => ordinal(n))
    .replace(/\b(\d+)\s?-\s?(\d+)\b/g, (_, a, b) => `${cardinal(a)} to ${cardinal(b)}`)
    .replace(/[%&@+=×÷<>~°€£¥©§]/g, (c) => ` ${SYMBOLS[c]} `)
    .replace(/(?<![\w.])[-−](\d)/g, 'minus $1')
    .replace(/(\d)(?=[A-Za-z])|([A-Za-z])(?=\d)/g, '$& ')
    .replace(/\b\d[\d,]*(?:\.\d+)?\b/g, (n) => (/^(1[1-9]|20)\d\d$/.test(n) ? year(+n) : decimal(n)));
  return s
    .replace(/:/g, ',')
    .replace(/[_*`^|\\/[\]{}#]/g, ' ')
    .replace(/\s+([.,!?;])/g, '$1')
    // Initials such as U.S. stay together.
    .replace(/([.,!?;])(?=[^\s"',.!?;)])/g, (p, _, at: number, all: string) =>
      p === '.' && /(?:^|[^A-Za-z])[A-Za-z]$/.test(all.slice(Math.max(0, at - 2), at)) ? p : `${p} `)
    .replace(/\s+/g, ' ')
    .trim();
}
