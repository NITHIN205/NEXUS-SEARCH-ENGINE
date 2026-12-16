import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRightLeft,
  BookOpen,
  Calculator,
  Check,
  Clock,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Copy,
  Droplets,
  Banknote,
  LoaderCircle,
  LocateFixed,
  Sun,
  Volume2,
  Wind,
} from 'lucide-react';
import { convertUnit, detectInstant, formatNumberSmart, type Instant } from '../../utils/instant';
import { copyText } from '../../utils/clipboard';

/**
 * Instant answer card shown above the results for quick questions: calculator, unit and currency
 * conversion, time zones, definitions and weather. Live data comes from free public services
 * (exchange rates, dictionary, Open-Meteo) straight from the browser; nothing is sent to NEXUS.
 */
export function InstantAnswer({ query, allowNetwork }: { query: string; allowNetwork: boolean }) {
  const instant = useMemo(() => detectInstant(query), [query]);
  if (!instant) return null;
  // Private mode: only answers worked out on this device (no calls to outside services).
  if (!allowNetwork && (instant.kind === 'currency' || instant.kind === 'define' || instant.kind === 'weather')) return null;
  switch (instant.kind) {
    case 'calc':
      return <CalcCard instant={instant} />;
    case 'unit':
      return <UnitCard instant={instant} />;
    case 'currency':
      return <CurrencyCard instant={instant} />;
    case 'time':
      return <TimeCard instant={instant} />;
    case 'define':
      return <DefineCard word={instant.word} />;
    case 'weather':
      return <WeatherCard place={instant.place} />;
  }
}

/* ------------------------------------------------------------------ shell */

function Card({ icon, label, children, source }: { icon: ReactNode; label: string; children: ReactNode; source?: ReactNode }) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      className="glass relative mt-6 border-cyan/25 p-5 shadow-[0_0_60px_-32px_rgba(0,217,245,0.45)] md:p-6"
      aria-label={`Instant answer: ${label}`}
      data-testid="instant-answer"
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px overflow-hidden" aria-hidden>
        <div className="h-px w-1/3 animate-scan bg-gradient-to-r from-transparent via-cyan to-transparent" />
      </div>
      <p className="mb-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
        {icon} {label}
      </p>
      {children}
      {source && <p className="mt-4 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-3">{source}</p>}
    </motion.section>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(text).then((ok) => {
          if (!ok) return;
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        });
      }}
      className="inline-flex items-center gap-1.5 border border-line/70 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-2 transition-colors hover:border-cyan/50 hover:text-cyan"
      aria-label="Copy answer"
    >
      {done ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />} {done ? 'Copied' : 'Copy'}
    </button>
  );
}

function Loading({ text }: { text: string }) {
  return (
    <p className="flex items-center gap-2 font-mono text-xs text-ink-3">
      <LoaderCircle className="h-3.5 w-3.5 animate-spin text-cyan" aria-hidden /> {text}
    </p>
  );
}

function fmt(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return String(v);
  if (v !== 0 && Math.abs(v) < 0.0001) return formatNumberSmart(v);
  return v.toLocaleString(undefined, { maximumFractionDigits: digits });
}

/* ------------------------------------------------------------------ calculator */

function CalcCard({ instant }: { instant: Extract<Instant, { kind: 'calc' }> }) {
  const result = formatNumberSmart(instant.value);
  return (
    <Card icon={<Calculator className="h-3.5 w-3.5" aria-hidden />} label="Calculator">
      <p className="font-mono text-sm text-ink-2">{instant.expression} =</p>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
        <p className="font-display text-4xl font-light text-ink md:text-5xl" data-testid="instant-value">
          {result}
        </p>
        <CopyButton text={String(parseFloat(instant.value.toPrecision(12)))} />
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ units */

function AmountInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/[^\d.,-]/g, ''))}
      inputMode="decimal"
      aria-label={label}
      className="w-32 border border-line bg-transparent px-2.5 py-1.5 font-mono text-lg text-ink focus:border-cyan/60 focus:outline-none"
    />
  );
}

function UnitCard({ instant }: { instant: Extract<Instant, { kind: 'unit' }> }) {
  const [amount, setAmount] = useState(String(instant.amount));
  const n = parseFloat(amount.replace(/,/g, ''));
  const value = Number.isFinite(n) ? convertUnit(n, instant.from, instant.to) : NaN;
  return (
    <Card icon={<ArrowRightLeft className="h-3.5 w-3.5" aria-hidden />} label={`Unit converter · ${instant.from.dim === 'temp' ? 'temperature' : instant.from.dim}`}>
      <div className="flex flex-wrap items-center gap-3">
        <AmountInput value={amount} onChange={setAmount} label={`Amount in ${instant.from.label}`} />
        <span className="font-mono text-sm text-ink-2">{instant.from.label} =</span>
      </div>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <p className="font-display text-4xl font-light text-ink md:text-5xl" data-testid="instant-value">
          {Number.isFinite(value) ? fmt(value, 6) : '—'} <span className="text-2xl text-ink-2">{instant.to.label}</span>
        </p>
        {Number.isFinite(value) && <CopyButton text={String(parseFloat(value.toPrecision(10)))} />}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ currency */

interface RateResult {
  rate: number;
  updated: string | null;
}

async function fetchRate(from: string, to: string, signal: AbortSignal): Promise<RateResult> {
  try {
    const r = await fetch(`https://open.er-api.com/v6/latest/${from}`, { signal });
    const j = (await r.json()) as { result?: string; rates?: Record<string, number>; time_last_update_utc?: string };
    const rate = j.rates?.[to];
    if (j.result === 'success' && typeof rate === 'number') return { rate, updated: j.time_last_update_utc ?? null };
  } catch (e) {
    if (signal.aborted) throw e;
  }
  // Second source if the first is down or does not know the currency.
  const f = from.toLowerCase();
  const r = await fetch(`https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${f}.json`, { signal });
  const j = (await r.json()) as Record<string, unknown> & { date?: string };
  const table = j[f] as Record<string, number> | undefined;
  const rate = table?.[to.toLowerCase()];
  if (typeof rate !== 'number') throw new Error('unknown currency');
  return { rate, updated: j.date ?? null };
}

function CurrencyCard({ instant }: { instant: Extract<Instant, { kind: 'currency' }> }) {
  const [amount, setAmount] = useState(String(instant.amount));
  const [rate, setRate] = useState<RateResult | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    fetchRate(instant.from, instant.to, ctrl.signal).then(setRate, () => !ctrl.signal.aborted && setFailed(true));
    return () => ctrl.abort();
  }, [instant.from, instant.to]);
  if (failed) return null;
  const n = parseFloat(amount.replace(/,/g, ''));
  const value = rate && Number.isFinite(n) ? n * rate.rate : NaN;
  return (
    <Card
      icon={<Banknote className="h-3.5 w-3.5" aria-hidden />}
      label="Currency converter"
      source={rate ? `1 ${instant.from} = ${fmt(rate.rate, 6)} ${instant.to}${rate.updated ? ` · rates from ${new Date(rate.updated).toLocaleDateString()}` : ''} · not for trading` : undefined}
    >
      {!rate ? (
        <Loading text="Fetching today's exchange rate…" />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <AmountInput value={amount} onChange={setAmount} label={`Amount in ${instant.from}`} />
            <span className="font-mono text-sm text-ink-2">{instant.from} =</span>
          </div>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
            <p className="font-display text-4xl font-light text-ink md:text-5xl" data-testid="instant-value">
              {Number.isFinite(value) ? fmt(value, 2) : '—'} <span className="text-2xl text-ink-2">{instant.to}</span>
            </p>
            {Number.isFinite(value) && <CopyButton text={value.toFixed(2)} />}
          </div>
        </>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ time zones */

function offsetMinutes(zone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return Math.round((asUtc - Math.floor(at.getTime() / 60000) * 60000) / 60000);
}

function TimeCard({ instant }: { instant: Extract<Instant, { kind: 'time' }> }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const time = now.toLocaleTimeString(undefined, { timeZone: instant.zone, hour: 'numeric', minute: '2-digit', second: '2-digit' });
  const date = now.toLocaleDateString(undefined, { timeZone: instant.zone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const diff = offsetMinutes(instant.zone, now) - offsetMinutes(localZone, now);
  const abs = Math.abs(diff);
  const diffText =
    diff === 0
      ? 'Same time as you'
      : `${Math.floor(abs / 60) ? `${Math.floor(abs / 60)} h ` : ''}${abs % 60 ? `${abs % 60} min ` : ''}${diff > 0 ? 'ahead of' : 'behind'} you`;
  return (
    <Card icon={<Clock className="h-3.5 w-3.5" aria-hidden />} label={`Time in ${instant.place}`} source={`Time zone ${instant.zone.replace(/_/g, ' ')}`}>
      <p className="font-display text-4xl font-light tabular-nums text-ink md:text-5xl" data-testid="instant-value">
        {time}
      </p>
      <p className="mt-2 text-sm text-ink-2">{date}</p>
      {instant.place !== 'your location' && <p className="mt-1 font-mono text-xs text-cyan/80">{diffText}</p>}
    </Card>
  );
}

/* ------------------------------------------------------------------ definitions */

interface DictEntry {
  word: string;
  phonetic?: string;
  phonetics?: { text?: string; audio?: string }[];
  meanings: { partOfSpeech: string; definitions: { definition: string; example?: string }[]; synonyms?: string[] }[];
  sourceUrls?: string[];
}

function DefineCard({ word }: { word: string }) {
  const [entry, setEntry] = useState<DictEntry | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<DictEntry[]>) : Promise.reject(new Error('not found'))))
      .then((list) => (list[0] ? setEntry(list[0]) : setFailed(true)))
      .catch(() => !ctrl.signal.aborted && setFailed(true));
    return () => ctrl.abort();
  }, [word]);
  if (failed) return null;
  const phonetic = entry?.phonetic ?? entry?.phonetics?.find((p) => p.text)?.text;
  const audio = entry?.phonetics?.find((p) => p.audio)?.audio;
  return (
    <Card
      icon={<BookOpen className="h-3.5 w-3.5" aria-hidden />}
      label="Dictionary"
      source={entry ? 'Definitions from Wiktionary via the Free Dictionary API' : undefined}
    >
      {!entry ? (
        <Loading text={`Looking up “${word}”…`} />
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-3">
            <p className="font-display text-3xl font-light text-ink md:text-4xl">{entry.word}</p>
            {phonetic && <span className="font-mono text-sm text-ink-2">{phonetic}</span>}
            {audio && (
              <button
                type="button"
                onClick={() => void new Audio(audio).play().catch(() => undefined)}
                className="inline-flex items-center gap-1 text-cyan hover:text-ink"
                aria-label={`Hear how to pronounce ${entry.word}`}
              >
                <Volume2 className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>
          <div className="mt-3 space-y-3">
            {entry.meanings.slice(0, 3).map((m, i) => (
              <div key={i}>
                <p className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-amber">{m.partOfSpeech}</p>
                <ol className="mt-1 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-ink">
                  {m.definitions.slice(0, 2).map((d, j) => (
                    <li key={j}>
                      {d.definition}
                      {d.example && <span className="block text-ink-2">“{d.example}”</span>}
                    </li>
                  ))}
                </ol>
                {m.synonyms && m.synonyms.length > 0 && (
                  <p className="mt-1 text-xs text-ink-3">Similar: {m.synonyms.slice(0, 5).join(', ')}</p>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ weather */

const WEATHER: [number[], string, typeof Sun][] = [
  [[0], 'Clear sky', Sun],
  [[1, 2], 'Partly cloudy', CloudSun],
  [[3], 'Overcast', Cloud],
  [[45, 48], 'Fog', CloudFog],
  [[51, 53, 55, 56, 57], 'Drizzle', CloudDrizzle],
  [[61, 63, 65, 66, 67, 80, 81, 82], 'Rain', CloudRain],
  [[71, 73, 75, 77, 85, 86], 'Snow', CloudSnow],
  [[95, 96, 99], 'Thunderstorm', CloudLightning],
];
function weatherInfo(code: number): { text: string; Icon: typeof Sun } {
  const hit = WEATHER.find(([codes]) => codes.includes(code));
  return hit ? { text: hit[1], Icon: hit[2] } : { text: 'Weather', Icon: Cloud };
}

interface Forecast {
  current: {
    temperature_2m: number;
    apparent_temperature: number;
    relative_humidity_2m: number;
    wind_speed_10m: number;
    weather_code: number;
  };
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: (number | null)[];
  };
}

interface Place {
  name: string;
  region: string;
  lat: number;
  lon: number;
}

async function geocode(place: string, signal: AbortSignal): Promise<Place | null> {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=5&language=en&format=json`, { signal });
  const j = (await r.json()) as { results?: { name: string; admin1?: string; country?: string; latitude: number; longitude: number }[] };
  const want = place.toLowerCase().split(/[,\s]+/)[0];
  // Only a place whose name matches what was typed ("weather app" must not show some village called App).
  const hit = j.results?.find((p) => p.name.toLowerCase().startsWith(want) || place.toLowerCase().startsWith(p.name.toLowerCase()));
  if (!hit) return null;
  return { name: hit.name, region: [hit.admin1, hit.country].filter(Boolean).join(', '), lat: hit.latitude, lon: hit.longitude };
}

async function forecast(p: { lat: number; lon: number }, signal: AbortSignal): Promise<Forecast> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3';
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error('forecast');
  return (await r.json()) as Forecast;
}

function WeatherCard({ place }: { place: string | null }) {
  const [where, setWhere] = useState<Place | null>(null);
  const [data, setData] = useState<Forecast | null>(null);
  const [failed, setFailed] = useState(false);
  const [locating, setLocating] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);

  useEffect(() => {
    if (!place && !coords) return;
    const ctrl = new AbortController();
    (async () => {
      const p: Place | null = coords ? { name: 'Your location', region: '', ...coords } : await geocode(place!, ctrl.signal);
      if (!p) throw new Error('no place');
      setWhere(p);
      setData(await forecast(p, ctrl.signal));
    })().catch(() => !ctrl.signal.aborted && setFailed(true));
    return () => ctrl.abort();
  }, [place, coords]);

  if (failed) return null;

  const locate = () => {
    if (!navigator.geolocation) return setFailed(true);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        // Rounded to about 1 km: enough for the forecast.
        setCoords({ lat: Math.round(pos.coords.latitude * 100) / 100, lon: Math.round(pos.coords.longitude * 100) / 100 });
      },
      () => {
        setLocating(false);
        setFailed(true);
      },
      { timeout: 15000, maximumAge: 600000 },
    );
  };

  const now = data ? weatherInfo(data.current.weather_code) : null;
  return (
    <Card icon={<CloudSun className="h-3.5 w-3.5" aria-hidden />} label="Weather" source={data ? 'Forecast by Open-Meteo' : undefined}>
      {!place && !coords ? (
        <button type="button" onClick={locate} disabled={locating} className="btn" data-testid="weather-locate">
          {locating ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <LocateFixed className="h-3.5 w-3.5" aria-hidden />}
          Use my location
        </button>
      ) : !data || !where || !now ? (
        <Loading text="Getting the forecast…" />
      ) : (
        <>
          <p className="text-sm text-ink-2">
            <span className="text-ink">{where.name}</span>
            {where.region && ` · ${where.region}`}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-5">
            <now.Icon className="h-12 w-12 text-amber" aria-hidden />
            <div>
              <p className="font-display text-5xl font-light text-ink" data-testid="instant-value">
                {Math.round(data.current.temperature_2m)}°C
                <span className="ml-2 text-lg text-ink-3">{Math.round((data.current.temperature_2m * 9) / 5 + 32)}°F</span>
              </p>
              <p className="text-sm text-ink-2">
                {now.text} · feels like {Math.round(data.current.apparent_temperature)}°C
              </p>
            </div>
            <div className="flex flex-col gap-1 font-mono text-xs text-ink-2">
              <span className="flex items-center gap-1.5">
                <Droplets className="h-3.5 w-3.5 text-cyan" aria-hidden /> Humidity {data.current.relative_humidity_2m}%
              </span>
              <span className="flex items-center gap-1.5">
                <Wind className="h-3.5 w-3.5 text-cyan" aria-hidden /> Wind {Math.round(data.current.wind_speed_10m)} km/h
              </span>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {data.daily.time.map((day, i) => {
              const d = weatherInfo(data.daily.weather_code[i]);
              const rain = data.daily.precipitation_probability_max[i];
              return (
                <div key={day} className="border border-line/60 px-3 py-2 text-center">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">
                    {i === 0 ? 'Today' : new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' })}
                  </p>
                  <d.Icon className="mx-auto my-1 h-5 w-5 text-amber" aria-label={d.text} />
                  <p className="text-sm text-ink">
                    {Math.round(data.daily.temperature_2m_max[i])}° <span className="text-ink-3">{Math.round(data.daily.temperature_2m_min[i])}°</span>
                  </p>
                  {rain != null && <p className="font-mono text-[10px] text-cyan/80">{rain}% rain</p>}
                </div>
              );
            })}
          </div>
        </>
      )}
    </Card>
  );
}
