/** Public NOAA NWPS adapter. No inferred crosswalks, interpolated values or persistent caches. */
export const NWPS = 'https://api.water.noaa.gov/nwps/v1';
export const HOUR = 3_600_000;
export const FORECAST_PERIODS = [24, 48, 72, 120, 168] as const;
export type ForecastKind = 'rfc' | 'nwm';
export type ForecastPoint = {
  time: string; value: number; unit: 'CFS' | 'ft';
  originalValue: number; originalUnit: string; segment: number;
};
export type ForecastSeries = {
  points: ForecastPoint[]; issuedAt: string; source: string;
  kind: ForecastKind; unit: 'CFS' | 'ft'; gapMs: number;
};
export type Forecast = {
  stationId: string; lid: string; reachId?: string; metadataURL: string;
  hydrographURL: string; flow?: ForecastSeries; stage?: ForecastSeries;
  checkedAt: number; notes: string[];
};
type RecordValue = Record<string, unknown>;
const record = (v: unknown): RecordValue => v && typeof v === 'object' && !Array.isArray(v) ? v as RecordValue : {};
const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const numeric = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
export function timestamp(v: unknown): string | null {
  const s = text(v);
  return /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(s) && Number.isFinite(Date.parse(s)) ? s : null;
}
export const pacific = (v: string | number) => new Date(v).toLocaleString('en-US', {
  timeZone: 'America/Los_Angeles', timeZoneName: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

/** The identifier, not a name or nearest NHD reach, must be in NOAA's own metadata. */
export function verifiedLocation(raw: unknown, stationId: string) {
  const m = record(raw), lid = text(m.lid).toUpperCase();
  if (!/^\d{8,15}$/.test(stationId) || text(m.usgsId) !== stationId || !/^[A-Z0-9]{5}$/.test(lid)) {
    throw Error('No verified NOAA association for USGS ' + stationId);
  }
  const reachId = typeof m.reachId === 'number' && Number.isSafeInteger(m.reachId) ? String(m.reachId) : text(m.reachId);
  return {stationId, lid, reachId: /^[1-9]\d{0,14}$/.test(reachId) ? reachId : undefined};
}

/** Exact factors: 1 kcfs = 1000 CFS; 1 international foot = 0.3048 m. */
export function unitFactor(unit: string, quantity: 'flow' | 'stage'): number | null {
  const u = unit.toLowerCase().replaceAll('³', '^3').replaceAll(' ', '');
  if (quantity === 'stage') return ['ft', 'feet'].includes(u) ? 1 : null;
  if (['cfs', 'ft^3/s', 'ft3/s'].includes(u)) return 1;
  if (u === 'kcfs') return 1000;
  if (['cms', 'm^3/s', 'm3/s'].includes(u)) return 1 / 0.3048 ** 3;
  return null;
}

function gapFor(times: number[]) {
  const sorted=[...new Set(times)].sort((a,b)=>a-b);
  const deltas = sorted.slice(1).map((t,i)=>t-sorted[i]).filter(d=>d>0).sort((a,b)=>a-b);
  // Conservative lower cadence detects missing intervals; never bridge >9 hours.
  return Math.min(9 * HOUR, Math.max(15 * 60_000, (deltas[Math.floor((deltas.length-1)/4)] || HOUR) * 1.5));
}

function series(rows: unknown, key: string, timeKey: string, unit: string, quantity: 'flow' | 'stage', issuedAt: unknown, source: string, kind: ForecastKind, now: number): ForecastSeries | undefined {
  const issued = timestamp(issuedAt), factor = unitFactor(unit, quantity);
  if (!issued || Date.parse(issued) > now + 5 * 60_000 || Date.parse(issued) < now - 14 * 24 * HOUR || factor === null || !Array.isArray(rows)) return;
  const entries = rows.map(record).map(r=>({r, time: timestamp(r[timeKey])}));
  // Invalid times cannot establish order or continuity; discard the product.
  if (entries.some(e=>!e.time)) return;
  entries.sort((a,b)=>Date.parse(a.time!)-Date.parse(b.time!));
  const points: ForecastPoint[] = [];
  let segment = 0;
  for (const {r,time} of entries) {
    const v = numeric(r[key]);
    // Missing/sentinel/invalid values break the line, including explicit nulls.
    if (v === null || v <= -999 || (quantity === 'flow' && v < 0)) { segment++; continue; }
    const t = Date.parse(time!);
    if (t < now - 14 * 24 * HOUR || t > now + 168 * HOUR) continue;
    const value = v * factor;
    if (!Number.isFinite(value) || Math.abs(value) > (quantity === 'flow' ? 1e8 : 1e4)) {segment++; continue;}
    const previous = points.at(-1);
    if (previous && Date.parse(previous.time) === t) {
      // Conflicting duplicates are ambiguous, so withhold the entire series.
      if (previous.value !== value) return;
      continue;
    }
    points.push({time: time!, value, unit: quantity === 'flow' ? 'CFS' : 'ft', originalValue: v, originalUnit: unit, segment});
  }
  if (!points.length) return;
  return {points, issuedAt: issued, source, kind, unit: quantity === 'flow' ? 'CFS' : 'ft', gapMs: gapFor(entries.map(e=>Date.parse(e.time!)))};
}

export function normalizeRFC(raw: unknown, lid: string, now = Date.now()) {
  const wrapper = record(raw), data = Array.isArray(wrapper.data) ? wrapper : record(wrapper.forecast);
  const result: {flow?: ForecastSeries; stage?: ForecastSeries} = {};
  for (const key of ['primary', 'secondary']) {
    const name = text(data[key+'Name']).toLowerCase(), unit = text(data[key+'Units']);
    const quantity = /flow|discharge/.test(name) ? 'flow' : /stage|height/.test(name) ? 'stage' : null;
    if (!quantity || result[quantity]) continue;
    result[quantity] = series(data.data, key, 'validTime', unit, quantity, data.issuedTime, 'NWS / RFC · '+lid, 'rfc', now);
  }
  return result;
}

/** Explicit product only: use NOAA's medium-range mean, otherwise its short-range series.
 * Never average ensemble members or splice distinct products/runs. */
export function normalizeNWM(raw: unknown, reachId: string, now = Date.now()): ForecastSeries | undefined {
  const data = record(raw), reach = record(data.reach);
  if (String(reach.reachId) !== reachId) return;
  for (const [group, member, label] of [['mediumRange','mean','medium-range ensemble mean'], ['shortRange','series','short-range']] as const) {
    const product = record(record(data[group])[member]);
    const s = series(product.data, 'flow', 'validTime', text(product.units), 'flow', product.referenceTime, 'NOAA NWM · '+label+' · reach '+reachId, 'nwm', now);
    if (s && forecastStatus(s, now) === 'current') return s;
  }
}

export function forecastStatus(s?: ForecastSeries, now = Date.now()): 'current' | 'stale' | 'expired' | 'unavailable' {
  if (!s?.points.length) return 'unavailable';
  if (Date.parse(s.points.at(-1)!.time) <= now) return 'expired';
  // Display policy, not a provider guarantee of validity.
  if (now - Date.parse(s.issuedAt) > (s.kind === 'rfc' ? 24 : 18) * HOUR) return 'stale';
  return 'current';
}
export const windowPoints = (s: ForecastSeries | undefined, hours: number, now = Date.now()) => s?.points.filter(p=>Date.parse(p.time)>now && Date.parse(p.time)<=now+hours*HOUR) || [];
export function contiguous(a: ForecastPoint, b: ForecastPoint, s: ForecastSeries) {return a.segment === b.segment && Date.parse(b.time)-Date.parse(a.time)<=s.gapMs;}
export function forecastPath(points: ForecastPoint[], s: ForecastSeries, x:(t:number)=>number, y:(v:number)=>number) {
  return points.map((p,i)=>`${!i||!contiguous(points[i-1],p,s)?'M':'L'}${x(Date.parse(p.time))},${y(p.value)}`).join(' ');
}
export function forecastAt(s:ForecastSeries, points:ForecastPoint[], target:number) {
  const point=points.reduce<ForecastPoint|null>((a,p)=>!a||Math.abs(Date.parse(p.time)-target)<Math.abs(Date.parse(a.time)-target)?p:a,null);
  if(!point || Math.abs(Date.parse(point.time)-target)>s.gapMs/3) return null;
  return point;
}
export function nearLead(s: ForecastSeries | undefined, hours: number, now = Date.now()) {
  if (!s || forecastStatus(s,now) !== 'current') return null;
  const target = now+hours*HOUR;
  // No extrapolation: the forecast must actually reach the requested lead.
  if (Date.parse(s.points.at(-1)!.time) < target || Date.parse(s.points[0].time)>target) return null;
  const p = s.points.reduce((a,b)=>Math.abs(Date.parse(a.time)-target)<=Math.abs(Date.parse(b.time)-target)?a:b);
  return Math.abs(Date.parse(p.time)-target)<=Math.min(3*HOUR,s.gapMs/3) ? p : null;
}
export function forecastTrend(s: ForecastSeries | undefined, hours: number, now = Date.now()) {
  const ps = windowPoints(s,hours,now), end = nearLead(s,hours,now);
  if (!s || !end || ps.length<2 || Date.parse(ps[0].time)-now>s.gapMs || !ps.every((p,i)=>!i||contiguous(ps[i-1],p,s))) return 'unknown';
  const last=ps.at(-1)!;
  if(Date.parse(end.time)>Date.parse(last.time)&&!contiguous(last,end,s)) return 'unknown';
  const delta = end.value-ps[0].value, tolerance = Math.max(1, Math.abs(ps[0].value)*.05);
  return Math.abs(delta)<=tolerance ? 'stable' : delta>0 ? 'rising' : 'falling';
}
export type FlowRange = {min: number|null; max: number|null};
export function rangeTransitions(s: ForecastSeries | undefined, hours: number, range?: FlowRange, now = Date.now()) {
  if (!s || forecastStatus(s,now)!=='current' || !range || range.min==null&&range.max==null) return [];
  const inside = (v:number) => (range.min==null||v>=range.min)&&(range.max==null||v<=range.max);
  const ps = windowPoints(s,hours,now);
  return ps.flatMap((p,i)=>i&&contiguous(ps[i-1],p,s)&&inside(p.value)!==inside(ps[i-1].value) ? [{entering:inside(p.value),from:ps[i-1],to:p}] : []);
}
export function matchesForecast(f: Forecast|undefined, filter: string, hours: number, range?: FlowRange, now = Date.now()) {
  if (filter==='all') return true;
  const s=f?.flow;
  if (filter==='available') return [s,f?.stage].some(series=>forecastStatus(series,now)==='current'&&windowPoints(series,hours,now).length>0);
  if (forecastStatus(s,now)!=='current' || !windowPoints(s,hours,now).length) return false;
  if (filter==='entering') return rangeTransitions(s,hours,range,now).some(t=>t.entering);
  return forecastTrend(s,hours,now)===filter;
}

// Same station ID is necessary but does not establish a common gauge zero / vertical datum.
// Keep this closed until both agencies' datum and location evidence has been reviewed.
export function stageOverlayVerified(_f: Forecast): boolean {return false;}

export class NOAAHTTPError extends Error {
  status: number;
  url: string;
  constructor(status: number, url: string) {super(`NOAA HTTP ${status}${status===429?' · rate limit; retry later':''}`);this.status=status;this.url=url;}
}
let active=0;
const waiting: (()=>void)[]=[];
async function json(path: string): Promise<unknown> {
  if (active>=2) await new Promise<void>(resolve=>waiting.push(resolve));
  else active++;
  try {
    const url=NWPS+path;
    const response=await fetch(url,{mode:'cors',credentials:'omit',headers:{Accept:'application/json'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20_000)});
    if (!response.ok) throw new NOAAHTTPError(response.status,url);
    return await response.json();
  } finally {const next=waiting.shift();if(next) next();else active--;}
}
export async function fetchForecast(stationId: string): Promise<Forecast> {
  if (!/^\d{8,15}$/.test(stationId)) throw Error('Invalid USGS station identifier');
  const m=verifiedLocation(await json('/gauges/'+stationId),stationId);
  const f: Forecast={...m,metadataURL:NWPS+'/gauges/'+m.lid,hydrographURL:'https://water.noaa.gov/gauges/'+m.lid.toLowerCase(),checkedAt:Date.now(),notes:[]};
  let rfc: ReturnType<typeof normalizeRFC> = {};
  try {rfc=normalizeRFC(await json('/gauges/'+m.lid+'/stageflow/forecast'),m.lid);}
  catch(e) {if (!(e instanceof NOAAHTTPError && e.status===404)) throw e;}
  f.flow=rfc.flow;f.stage=rfc.stage;
  if (forecastStatus(f.flow)!=='current' && m.reachId) {
    try {
      const model=normalizeNWM(await json('/reaches/'+m.reachId+'/streamflow'),m.reachId);
      if (model) {if (f.flow) f.notes.push('RFC flow '+forecastStatus(f.flow)+'; displaying the current numerical model.');f.flow=model;}
    } catch(e) {f.notes.push('National Water Model unavailable: '+(e instanceof Error?e.message:'request failed'));}
  }
  if (f.stage) f.notes.push('NOAA stage uses the NOAA gauge datum. USGS stage overlay withheld: common gauge zero / datum has not been verified.');
  return f;
}

const cache = new Map<string,{at:number;promise:Promise<Forecast>}>();
export function loadForecast(stationId:string, refresh=false) {
  const now=Date.now();
  for (const [key,value] of cache) if (now-value.at>15*60_000) cache.delete(key);
  if (!refresh && cache.has(stationId)) return cache.get(stationId)!.promise;
  if (cache.size>=64) cache.delete(cache.keys().next().value!);
  const promise=fetchForecast(stationId);
  cache.set(stationId,{at:now,promise});
  promise.catch(()=>{if(cache.get(stationId)?.promise===promise)cache.delete(stationId)});
  return promise;
}
