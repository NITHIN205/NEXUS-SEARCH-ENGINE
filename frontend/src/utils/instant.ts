/**
 * Instant answers: recognises quick questions (math, unit and currency conversion, time zones,
 * word definitions, weather) so the answer can be shown in a card above the results.
 * Everything here is pure parsing; the card fetches live data (rates, weather, dictionary) itself.
 */

export type Instant =
  | { kind: 'calc'; expression: string; value: number }
  | { kind: 'unit'; amount: number; from: UnitDef; to: UnitDef; value: number }
  | { kind: 'currency'; amount: number; from: string; to: string }
  | { kind: 'time'; place: string; zone: string }
  | { kind: 'define'; word: string }
  | { kind: 'weather'; place: string | null };

/* ------------------------------------------------------------------ calculator */

const FUNCS: Record<string, (x: number) => number> = {
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  ln: Math.log,
  log: Math.log10,
  exp: Math.exp,
  // Trigonometry in degrees, as people type it ("sin 30").
  sin: (d) => Math.sin((d * Math.PI) / 180),
  cos: (d) => Math.cos((d * Math.PI) / 180),
  tan: (d) => Math.tan((d * Math.PI) / 180),
};
const CONSTS: Record<string, number> = { pi: Math.PI, π: Math.PI, e: Math.E };

type Tok = { t: 'num'; v: number } | { t: 'op'; v: string } | { t: 'id'; v: string } | { t: '('} | { t: ')' };

function tokenize(src: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^(\d+(?:\.\d+)?|\.\d+)/.exec(src.slice(i));
    if (num) {
      out.push({ t: 'num', v: parseFloat(num[1]) });
      i += num[1].length;
      continue;
    }
    if (src.startsWith('**', i)) {
      out.push({ t: 'op', v: '^' });
      i += 2;
      continue;
    }
    if ('+-*/^%!×÷'.includes(c)) {
      out.push({ t: 'op', v: c === '×' ? '*' : c === '÷' ? '/' : c });
      i++;
      continue;
    }
    if (c === '(' || c === ')') {
      out.push({ t: c });
      i++;
      continue;
    }
    const id = /^([a-zπ]+)/i.exec(src.slice(i));
    if (id) {
      const word = id[1].toLowerCase();
      if (word === 'x') out.push({ t: 'op', v: '*' });
      else if (word === 'of') out.push({ t: 'op', v: 'of' });
      else if (word === 'mod') out.push({ t: 'op', v: 'mod' });
      else if (word in FUNCS || word in CONSTS) out.push({ t: 'id', v: word });
      else return null;
      i += id[1].length;
      continue;
    }
    return null;
  }
  return out;
}

/** Recursive-descent evaluator: + - * / mod ^ ! %, "20% of 500", functions and constants. Never uses eval. */
function evaluate(tokens: Tok[]): number | null {
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (v: string) => {
    const t = peek();
    return t && t.t === 'op' && t.v === v;
  };

  const expr = (): number => {
    let left = term();
    while (isOp('+') || isOp('-')) {
      const op = (tokens[pos++] as { v: string }).v;
      // "200 + 10%" means 200 plus 10% of 200, as on a calculator.
      const pct = percentTerm();
      const right = pct != null ? (left * pct) / 100 : term();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };
  const percentTerm = (): number | null => {
    const save = pos;
    const t = peek();
    const next = tokens[pos + 1];
    const after = tokens[pos + 2];
    if (t && t.t === 'num' && next && next.t === 'op' && next.v === '%' && (!after || after.t === 'op' && (after.v === '+' || after.v === '-'))) {
      pos += 2;
      return t.v;
    }
    pos = save;
    return null;
  };
  const term = (): number => {
    let left = power();
    for (;;) {
      if (isOp('*')) {
        pos++;
        left *= power();
      } else if (isOp('/')) {
        pos++;
        left /= power();
      } else if (isOp('mod')) {
        pos++;
        left %= power();
      } else if (isOp('of')) {
        pos++;
        left *= power(); // "20% of 500": the % already divided by 100
      } else if (peek() && (peek().t === '(' || peek().t === 'id')) {
        left *= power(); // implicit multiplication: 2pi, 3(4+1)
      } else break;
    }
    return left;
  };
  const power = (): number => {
    const base = unary();
    if (isOp('^')) {
      pos++;
      return Math.pow(base, power()); // right-associative
    }
    return base;
  };
  const unary = (): number => {
    if (isOp('-')) {
      pos++;
      return -unary();
    }
    if (isOp('+')) {
      pos++;
      return unary();
    }
    return postfix();
  };
  const postfix = (): number => {
    let v = primary();
    for (;;) {
      if (isOp('!')) {
        pos++;
        if (v < 0 || v > 170 || !Number.isInteger(v)) throw new Error('factorial');
        let f = 1;
        for (let k = 2; k <= v; k++) f *= k;
        v = f;
      } else if (isOp('%')) {
        pos++;
        v /= 100;
      } else break;
    }
    return v;
  };
  const primary = (): number => {
    const t = tokens[pos++];
    if (!t) throw new Error('end');
    if (t.t === 'num') return t.v;
    if (t.t === '(') {
      const v = expr();
      if (!peek() || peek().t !== ')') throw new Error('paren');
      pos++;
      return v;
    }
    if (t.t === 'id') {
      if (t.v in CONSTS) return CONSTS[t.v];
      return FUNCS[t.v](unary());
    }
    throw new Error('token');
  };

  try {
    const v = expr();
    if (pos !== tokens.length) return null;
    return v;
  } catch {
    return null;
  }
}

function parseCalc(q: string): Instant | null {
  let s = q
    .toLowerCase()
    .replace(/^(calculate|calc|compute|solve|evaluate|what is|what's|whats)\s+/, '')
    .replace(/\s*=\s*\??$/, '')
    .replace(/\?$/, '')
    .trim();
  if (!s || s.length > 120) return null;
  if (/^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}$/.test(s)) return null; // a date, not a sum
  if (/^\+?\d[\d\s-]{7,}$/.test(s)) return null; // a phone number
  s = s.replace(/(\d),(?=\d{3}\b)/g, '$1'); // 1,000,000
  s = s.replace(/\s*\bpercent\b/g, '%'); // "20 percent of 500"
  s = s.replace(/(\d)\s*%\s*(?=[\d(.])/g, '$1% of '); // "20%500" and "20% 500" mean 20% of 500
  const tokens = tokenize(s);
  if (!tokens || tokens.length < 2) return null;
  // Needs real math: an operator between values or a function, not just "2024".
  // Needs two values with an operator, a function, or a factorial/percent: not just "2024" or "-5".
  const values = tokens.filter((t) => t.t === 'num' || (t.t === 'id' && t.v in CONSTS)).length;
  const hasOp = tokens.some((t) => t.t === 'op');
  const hasFunc = tokens.some((t) => t.t === 'id' && t.v in FUNCS);
  const hasPostfix = tokens.some((t) => t.t === 'op' && (t.v === '!' || t.v === '%'));
  if (!((values >= 2 && hasOp) || hasFunc || (values >= 1 && hasPostfix))) return null;
  const value = evaluate(tokens);
  if (value == null || !Number.isFinite(value)) return null;
  return { kind: 'calc', expression: s, value };
}

/* ------------------------------------------------------------------ units */

export interface UnitDef {
  id: string;
  label: string;
  dim: string;
  /** Multiply by this to get the base unit (not used for temperature). */
  factor: number;
}

const U = (id: string, label: string, dim: string, factor: number, aliases: string[]): [UnitDef, string[]] => [
  { id, label, dim, factor },
  [id, ...aliases],
];

const UNIT_LIST: [UnitDef, string[]][] = [
  // length (metre)
  U('mm', 'millimetres', 'length', 0.001, ['millimeter', 'millimeters', 'millimetre', 'millimetres']),
  U('cm', 'centimetres', 'length', 0.01, ['centimeter', 'centimeters', 'centimetre', 'centimetres']),
  U('m', 'metres', 'length', 1, ['meter', 'meters', 'metre', 'metres']),
  U('km', 'kilometres', 'length', 1000, ['kilometer', 'kilometers', 'kilometre', 'kilometres', 'kms']),
  U('in', 'inches', 'length', 0.0254, ['inch', 'inches', '"']),
  U('ft', 'feet', 'length', 0.3048, ['foot', 'feet', "'"]),
  U('yd', 'yards', 'length', 0.9144, ['yard', 'yards']),
  U('mi', 'miles', 'length', 1609.344, ['mile', 'miles']),
  U('nmi', 'nautical miles', 'length', 1852, ['nautical mile', 'nautical miles']),
  // mass (kilogram)
  U('mg', 'milligrams', 'mass', 1e-6, ['milligram', 'milligrams']),
  U('g', 'grams', 'mass', 0.001, ['gram', 'grams', 'gm', 'gms']),
  U('kg', 'kilograms', 'mass', 1, ['kilogram', 'kilograms', 'kgs', 'kilo', 'kilos']),
  U('t', 'tonnes', 'mass', 1000, ['tonne', 'tonnes', 'ton', 'tons', 'metric ton']),
  U('oz', 'ounces', 'mass', 0.028349523125, ['ounce', 'ounces']),
  U('lb', 'pounds', 'mass', 0.45359237, ['lbs', 'pound', 'pounds']),
  U('st', 'stone', 'mass', 6.35029318, ['stone', 'stones']),
  // volume (litre)
  U('ml', 'millilitres', 'volume', 0.001, ['milliliter', 'milliliters', 'millilitre', 'millilitres']),
  U('l', 'litres', 'volume', 1, ['liter', 'liters', 'litre', 'litres', 'ltr']),
  U('cup', 'cups', 'volume', 0.2365882365, ['cups']),
  U('tbsp', 'tablespoons', 'volume', 0.01478676478, ['tablespoon', 'tablespoons']),
  U('tsp', 'teaspoons', 'volume', 0.00492892159, ['teaspoon', 'teaspoons']),
  U('floz', 'fluid ounces', 'volume', 0.0295735295625, ['fl oz', 'fluid ounce', 'fluid ounces']),
  U('gal', 'US gallons', 'volume', 3.785411784, ['gallon', 'gallons']),
  // speed (m/s)
  U('kmh', 'km/h', 'speed', 1 / 3.6, ['km/h', 'kph', 'kmph']),
  U('mph', 'mph', 'speed', 0.44704, ['miles per hour']),
  U('ms', 'm/s', 'speed', 1, ['m/s', 'meters per second', 'metres per second']),
  U('knot', 'knots', 'speed', 0.514444, ['knots', 'kn']),
  // area (m²)
  U('sqft', 'square feet', 'area', 0.09290304, ['sq ft', 'square foot', 'square feet', 'ft2']),
  U('sqm', 'square metres', 'area', 1, ['sq m', 'm2', 'square meter', 'square meters', 'square metre', 'square metres']),
  U('acre', 'acres', 'area', 4046.8564224, ['acres']),
  U('hectare', 'hectares', 'area', 10000, ['hectares', 'ha']),
  // data (byte)
  U('b', 'bytes', 'data', 1, ['byte', 'bytes']),
  U('kb', 'KB', 'data', 1024, ['kilobyte', 'kilobytes']),
  U('mb', 'MB', 'data', 1024 ** 2, ['megabyte', 'megabytes']),
  U('gb', 'GB', 'data', 1024 ** 3, ['gigabyte', 'gigabytes']),
  U('tb', 'TB', 'data', 1024 ** 4, ['terabyte', 'terabytes']),
  // time (second)
  U('sec', 'seconds', 'time', 1, ['s', 'second', 'seconds', 'secs']),
  U('min', 'minutes', 'time', 60, ['minute', 'minutes', 'mins']),
  U('hr', 'hours', 'time', 3600, ['h', 'hour', 'hours', 'hrs']),
  U('day', 'days', 'time', 86400, ['days']),
  U('week', 'weeks', 'time', 604800, ['weeks']),
  U('year', 'years', 'time', 31557600, ['years', 'yr', 'yrs']),
  // temperature (special)
  U('c', '°C', 'temp', 1, ['°c', 'celsius', 'centigrade', 'degc', 'degree celsius', 'degrees celsius']),
  U('f', '°F', 'temp', 1, ['°f', 'fahrenheit', 'degf', 'degree fahrenheit', 'degrees fahrenheit']),
  U('k', 'K', 'temp', 1, ['kelvin']),
];

const UNIT_BY_NAME = new Map<string, UnitDef>();
for (const [def, names] of UNIT_LIST) for (const n of names) UNIT_BY_NAME.set(n.toLowerCase(), def);

function toCelsius(v: number, u: string): number {
  return u === 'c' ? v : u === 'f' ? ((v - 32) * 5) / 9 : v - 273.15;
}
function fromCelsius(c: number, u: string): number {
  return u === 'c' ? c : u === 'f' ? (c * 9) / 5 + 32 : c + 273.15;
}

export function convertUnit(amount: number, from: UnitDef, to: UnitDef): number {
  if (from.dim === 'temp') return fromCelsius(toCelsius(amount, from.id), to.id);
  return (amount * from.factor) / to.factor;
}

const CONVERT = /^(?:convert\s+)?(-?\d[\d,]*(?:\.\d+)?|-?\.\d+)\s*([^\d]+?)\s+(?:to|in|into|as|=)\s+([^\d]+?)\??$/i;

function parseUnit(q: string): Instant | null {
  const m = CONVERT.exec(q.trim());
  if (!m) return null;
  const amount = parseFloat(m[1].replace(/,/g, ''));
  const from = UNIT_BY_NAME.get(m[2].trim().toLowerCase());
  const to = UNIT_BY_NAME.get(m[3].trim().toLowerCase());
  if (!from || !to || from.dim !== to.dim || !Number.isFinite(amount)) return null;
  return { kind: 'unit', amount, from, to, value: convertUnit(amount, from, to) };
}

/* ------------------------------------------------------------------ currency */

const CURRENCY_NAMES: Record<string, string> = {
  $: 'USD', dollar: 'USD', dollars: 'USD', 'us dollar': 'USD', 'us dollars': 'USD', bucks: 'USD',
  '₹': 'INR', rs: 'INR', rupee: 'INR', rupees: 'INR', 'indian rupee': 'INR', 'indian rupees': 'INR',
  '€': 'EUR', euro: 'EUR', euros: 'EUR',
  '£': 'GBP', pound: 'GBP', pounds: 'GBP', 'pound sterling': 'GBP', 'british pound': 'GBP', 'british pounds': 'GBP',
  '¥': 'JPY', yen: 'JPY', yuan: 'CNY', rmb: 'CNY', dirham: 'AED', dirhams: 'AED', riyal: 'SAR', riyals: 'SAR',
  'canadian dollar': 'CAD', 'canadian dollars': 'CAD', 'australian dollar': 'AUD', 'australian dollars': 'AUD',
  'singapore dollar': 'SGD', 'singapore dollars': 'SGD', franc: 'CHF', francs: 'CHF', won: 'KRW', ruble: 'RUB',
  rubles: 'RUB', taka: 'BDT', 'pakistani rupee': 'PKR', 'sri lankan rupee': 'LKR', 'nepali rupee': 'NPR',
  ringgit: 'MYR', baht: 'THB', peso: 'MXN', pesos: 'MXN', real: 'BRL', reais: 'BRL', lira: 'TRY', rand: 'ZAR',
  bitcoin: 'BTC',
};
/** Common ISO codes accepted as typed ("usd", "inr"); any 3-letter code the rate feed knows is checked later. */
const ISO = new Set(
  'USD INR EUR GBP JPY CNY AED SAR CAD AUD SGD CHF KRW RUB BDT PKR LKR NPR MYR THB MXN BRL TRY ZAR NZD HKD SEK NOK DKK PLN IDR PHP VND KWD QAR OMR BHD EGP NGN KES ILS CZK HUF'.split(' '),
);

function currencyCode(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  if (CURRENCY_NAMES[t]) return CURRENCY_NAMES[t];
  const up = t.toUpperCase();
  return ISO.has(up) ? up : null;
}

function parseCurrency(q: string): Instant | null {
  const s = q.trim().replace(/\?$/, '');
  // "100 usd to inr", "$100 in rupees", "usd to inr" (amount 1), "convert 50 euro to dollars"
  const m = /^(?:convert\s+)?([$₹€£¥])?\s*(\d[\d,]*(?:\.\d+)?)?\s*([a-z][a-z ]{0,20}?|[$₹€£¥])?\s+(?:to|in|into)\s+([a-z][a-z ]{0,20}|[$₹€£¥])$/i.exec(s);
  if (!m) return null;
  const amount = m[2] ? parseFloat(m[2].replace(/,/g, '')) : 1;
  const from = currencyCode(m[1] ?? m[3] ?? '');
  const to = currencyCode(m[4]);
  if (!from || !to || from === to || !Number.isFinite(amount)) return null;
  return { kind: 'currency', amount, from, to };
}

/* ------------------------------------------------------------------ time zones */

const ZONE_ALIASES: Record<string, string> = {
  india: 'Asia/Kolkata', ist: 'Asia/Kolkata', delhi: 'Asia/Kolkata', 'new delhi': 'Asia/Kolkata', mumbai: 'Asia/Kolkata',
  bangalore: 'Asia/Kolkata', bengaluru: 'Asia/Kolkata', chennai: 'Asia/Kolkata', hyderabad: 'Asia/Kolkata',
  kolkata: 'Asia/Kolkata', pune: 'Asia/Kolkata', ahmedabad: 'Asia/Kolkata', kochi: 'Asia/Kolkata', jaipur: 'Asia/Kolkata',
  usa: 'America/New_York', us: 'America/New_York', america: 'America/New_York', 'united states': 'America/New_York',
  'new york': 'America/New_York', nyc: 'America/New_York', est: 'America/New_York', edt: 'America/New_York',
  washington: 'America/New_York', boston: 'America/New_York', miami: 'America/New_York', atlanta: 'America/New_York',
  california: 'America/Los_Angeles', 'san francisco': 'America/Los_Angeles', la: 'America/Los_Angeles',
  seattle: 'America/Los_Angeles', 'silicon valley': 'America/Los_Angeles', pst: 'America/Los_Angeles', pdt: 'America/Los_Angeles',
  texas: 'America/Chicago', houston: 'America/Chicago', dallas: 'America/Chicago', cst: 'America/Chicago',
  denver: 'America/Denver', mst: 'America/Denver',
  uk: 'Europe/London', england: 'Europe/London', britain: 'Europe/London', 'united kingdom': 'Europe/London', gmt: 'Etc/GMT',
  bst: 'Europe/London', utc: 'UTC',
  uae: 'Asia/Dubai', 'abu dhabi': 'Asia/Dubai', japan: 'Asia/Tokyo', jst: 'Asia/Tokyo', china: 'Asia/Shanghai',
  beijing: 'Asia/Shanghai', korea: 'Asia/Seoul', 'south korea': 'Asia/Seoul', australia: 'Australia/Sydney',
  canada: 'America/Toronto', germany: 'Europe/Berlin', france: 'Europe/Paris', italy: 'Europe/Rome', spain: 'Europe/Madrid',
  netherlands: 'Europe/Amsterdam', switzerland: 'Europe/Zurich', russia: 'Europe/Moscow', cet: 'Europe/Paris',
  brazil: 'America/Sao_Paulo', mexico: 'America/Mexico_City', pakistan: 'Asia/Karachi', bangladesh: 'Asia/Dhaka',
  nepal: 'Asia/Kathmandu', 'sri lanka': 'Asia/Colombo', colombo: 'Asia/Colombo', 'saudi arabia': 'Asia/Riyadh', saudi: 'Asia/Riyadh',
  qatar: 'Asia/Qatar', doha: 'Asia/Qatar', kuwait: 'Asia/Kuwait', oman: 'Asia/Muscat', 'new zealand': 'Pacific/Auckland',
  nz: 'Pacific/Auckland', malaysia: 'Asia/Kuala_Lumpur', thailand: 'Asia/Bangkok', indonesia: 'Asia/Jakarta',
  philippines: 'Asia/Manila', vietnam: 'Asia/Ho_Chi_Minh', 'hong kong': 'Asia/Hong_Kong', taiwan: 'Asia/Taipei',
  egypt: 'Africa/Cairo', nigeria: 'Africa/Lagos', kenya: 'Africa/Nairobi', 'south africa': 'Africa/Johannesburg',
  turkey: 'Europe/Istanbul', israel: 'Asia/Jerusalem', ireland: 'Europe/Dublin', sweden: 'Europe/Stockholm',
};

let zoneIndex: Map<string, string> | null = null;
function zoneByCity(place: string): string | null {
  if (!zoneIndex) {
    zoneIndex = new Map();
    let zones: string[] = [];
    try {
      zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
    } catch {
      zones = [];
    }
    for (const z of zones) {
      const city = z.split('/').pop()!.replace(/_/g, ' ').toLowerCase();
      if (!zoneIndex.has(city)) zoneIndex.set(city, z);
    }
  }
  return zoneIndex.get(place) ?? null;
}

function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function parseTime(q: string): Instant | null {
  const s = q.trim().toLowerCase().replace(/[?.!]+$/, '');
  if (/^(what(?:'s| is) the )?(current )?time( now)?$/.test(s)) {
    return { kind: 'time', place: 'your location', zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  }
  const m =
    /^(?:what(?:'s| is) the )?(?:current |local )?time(?: now| right now)? (?:in|at) (.+)$/.exec(s) ??
    /^(.+?) (?:local )?time(?: now)?$/.exec(s) ??
    /^time zone (?:of|in) (.+)$/.exec(s);
  if (!m) return null;
  const place = m[1].trim();
  if (!place || place.length > 40) return null;
  const zone = ZONE_ALIASES[place] ?? zoneByCity(place);
  if (!zone || !validZone(zone)) return null;
  return { kind: 'time', place: place.replace(/\b\w/g, (c) => c.toUpperCase()), zone };
}

/* ------------------------------------------------------------------ definitions */

function parseDefine(q: string): Instant | null {
  const s = q.trim().toLowerCase().replace(/[?.!]+$/, '');
  const m =
    /^(?:define|definition of|meaning of|what is the meaning of|dictionary)\s+([a-z][a-z'-]{1,40})$/.exec(s) ??
    /^what does ([a-z][a-z'-]{1,40}) mean$/.exec(s) ??
    /^([a-z][a-z'-]{1,40}) (?:meaning|definition|define)$/.exec(s);
  return m ? { kind: 'define', word: m[1] } : null;
}

/* ------------------------------------------------------------------ weather */

function parseWeather(q: string): Instant | null {
  const s = q.trim().toLowerCase().replace(/[?.!]+$/, '');
  if (/^(?:the )?(weather|temperature|forecast)(?: today| now| tomorrow)?$/.test(s)) return { kind: 'weather', place: null };
  const m =
    /^(?:what(?:'s| is) the )?(?:weather|temperature|forecast)(?: today| now| tomorrow)? (?:in|at|for|of) (.+)$/.exec(s) ??
    /^(?:weather|forecast) (.+)$/.exec(s) ??
    /^(.+?) (?:weather|temperature|forecast)(?: today| now| tomorrow| this week)?$/.exec(s);
  if (!m) return null;
  const place = m[1].replace(/\b(today|now|tomorrow)\b/g, '').trim();
  if (!place || place.length > 50 || /\d{3,}/.test(place)) return null;
  // "body temperature", "room temperature": not a place.
  if (/^(normal |average |human )?(body|room|water|core|oven|cpu|gpu|skin|baby|sea|ocean|boiling|melting|freezing|critical|surface|color|colour)\b/.test(place)) return null;
  return { kind: 'weather', place };
}

/* ------------------------------------------------------------------ entry */

/** The instant answer for a query, or null when it is an ordinary search. */
export function detectInstant(query: string): Instant | null {
  const q = query.trim();
  if (!q || q.length > 160) return null;
  return parseUnit(q) ?? parseCurrency(q) ?? parseTime(q) ?? parseWeather(q) ?? parseDefine(q) ?? parseCalc(q);
}

/** Readable number: up to 10 significant digits, no float noise ("0.1+0.2" → 0.3). */
export function formatNumberSmart(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  if (v !== 0 && (Math.abs(v) >= 1e15 || Math.abs(v) < 1e-6)) return v.toExponential(6).replace(/\.?0+e/, 'e');
  const rounded = parseFloat(v.toPrecision(12));
  return rounded.toLocaleString(undefined, { maximumFractionDigits: 10 });
}
