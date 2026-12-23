import {useEffect,useRef,useState} from 'react';
import {loadHistory,type Point,type Station} from '../lib/usgs';
import type {Preference} from '../lib/analysis';
import {FORECAST_PERIODS,HOUR,forecastStatus,forecastTrend,nearLead,pacific,rangeTransitions,windowPoints,type Forecast,type ForecastPoint} from '../lib/forecast';
import Hydrograph from './hydrograph';

const number=(v:number)=>v.toLocaleString('en-US',{maximumFractionDigits:1});
function Value({point}:{point:ForecastPoint|null|undefined}) {
  return point?<><b>{number(point.value)} CFS</b><small>{pacific(point.time)}</small></>:<span>Unavailable</span>;
}

/** Native top-layer details keep the existing map and station-panel dimensions intact. */
export default function ForecastDetails({station,forecast,loading,error,hours,onHours,onRefresh,preference}:{station:Station;forecast?:Forecast;loading:boolean;error:string;hours:number;onHours:(hours:number)=>void;onRefresh:()=>void;preference?:Preference}) {
  const dialog=useRef<HTMLDialogElement>(null),[open,setOpen]=useState(false);
  useEffect(()=>{setOpen(false);dialog.current?.close()},[station.id]);
  const flow=forecast?.flow,stage=forecast?.stage,status=forecastStatus(flow),points=windowPoints(flow,hours);
  const peak=points.reduce<ForecastPoint|null>((a,p)=>!a||p.value>a.value?p:a,null),minimum=points.reduce<ForecastPoint|null>((a,p)=>!a||p.value<a.value?p:a,null);
  const trend=forecastTrend(flow,hours),transitions=rangeTransitions(flow,hours,preference);
  const duration=flow?.points.length?Math.max(0,(Date.parse(flow.points.at(-1)!.time)-Date.now())/HOUR):0;
  const label=loading?'Checking forecast…':status==='current'?`${flow?.kind==='nwm'?'Model':'Forecast'} · ${trend==='unknown'?'available':trend==='stable'?'relatively stable':trend}`:status==='unavailable'&&forecastStatus(stage)==='current'?'Height forecast available':status==='stale'?'Forecast stale':status==='expired'?'Forecast expired':'Forecast unavailable';
  return <><button className="forecast-trigger" onClick={()=>{dialog.current?.showModal();setOpen(true)}} aria-haspopup="dialog">{label}</button>
  <dialog ref={dialog} className="forecast-dialog" aria-label="River forecast details" onClose={()=>setOpen(false)} onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
    <div className="forecast-heading"><div><small>NOAA RIVER FORECAST</small><h2>{station.name}</h2><span>USGS {station.id}{forecast?' · NOAA '+forecast.lid:''}</span></div><button aria-label="Close forecast" onClick={()=>dialog.current?.close()}>×</button></div>
    <div className="forecast-controls"><label>Forecast period<select aria-label="Forecast period" value={hours} onChange={e=>onHours(Number(e.target.value))}>{FORECAST_PERIODS.map(h=><option value={h} key={h}>{h<100?h+' hours':h/24+' days'}{h===72?' · default':''}</option>)}</select></label><button onClick={onRefresh} disabled={loading}>Refresh forecast</button><small>Pacific time · {duration?`Available through ${pacific(flow!.points.at(-1)!.time)} (≈${number(duration)}h)`:'No future flow values available'}</small></div>
    {loading&&<p role="status">Requesting public NOAA data…</p>}
    {error&&<p className="forecast-notice" role="status">Forecast unavailable · {error}. No substitute predictions are displayed.</p>}
    {!loading&&!error&&status==='unavailable'&&<p role="status">Forecast unavailable. NOAA has no supported flow forecast with a verified association to this USGS gauge.</p>}
    {(status==='stale'||status==='expired')&&<p className="forecast-notice" role="status">Forecast {status}. Older values are labeled for inspection and excluded from forecast filters and personal range comparisons.</p>}
    {flow&&<><div className="forecast-source"><b>{flow.source}</b><span>{flow.kind==='rfc'?'Official NWS river forecast':'Numerical model forecast · not an official RFC forecast'}</span><small>{flow.kind==='nwm'?'Model reference':'Issued'} {pacific(flow.issuedAt)}</small></div>
    <dl className="forecast-summary"><div><dt>Observed now · USGS</dt><dd>{station.flow?<><b>{number(station.flow.value)} CFS</b><small>{pacific(station.flow.time)}{Date.now()-Date.parse(station.flow.time)>2*HOUR?' · stale':''}</small></>:<span>Unavailable</span>}</dd></div>{[24,48,72].map(h=><div key={h}><dt>Forecast ≈{h}h</dt><dd><Value point={nearLead(flow,h)}/></dd></div>)}<div><dt>Peak in displayed period</dt><dd><Value point={peak}/></dd></div><div><dt>Minimum in displayed period</dt><dd><Value point={minimum}/></dd></div></dl>
    <p className="forecast-trend">{hours}h trend: <b>{trend==='unknown'?'insufficient continuous coverage':trend==='stable'?'relatively stable':trend}</b></p>
    {preference&&(preference.min!=null||preference.max!=null)?<div className="forecast-preference"><b>My flow range: {preference.min??'No minimum'}–{preference.max??'No maximum'} CFS</b>{status==='current'?transitions.length?<ul>{transitions.map(t=><li key={t.to.time}>{t.entering?'Enters':'Leaves'} between {pacific(t.from.time)} and {pacific(t.to.time)} · first forecast {number(t.to.value)} CFS</li>)}</ul>:<p>No range transition in the available, continuous forecast intervals.</p>:<p>Range comparison unavailable for a {status} forecast.</p>}<small>Personal fishing / rafting preferences only. Not official safety guidance; gaps and unreported times are not assessed.</small></div>:<p className="micro">Set station flow preferences to compare forecast values with your fishing or rafting range.</p>}
    </>}
    {open&&flow&&<ForecastHistory station={station} forecast={forecast!} hours={hours}/>}
    {stage&&open&&<section className="forecast-stage"><h3>NOAA gauge height · own datum</h3><p className="micro">{stage.source} · issued {pacific(stage.issuedAt)} · {forecastStatus(stage)}</p><Hydrograph series={[]} unit="ft" forecast={stage} forecastHours={hours}/><small>USGS height is not overlaid until common location and gauge zero / vertical datum are verified. Values are feet relative to NOAA’s gauge datum.</small></section>}
    {forecast?.notes.map(n=><p className="micro" key={n}>{n}</p>)}
    {forecast&&<div className="forecast-links"><a href={forecast.hydrographURL} target="_blank" rel="noreferrer">Official NOAA hydrograph ↗</a><a href={forecast.metadataURL} target="_blank" rel="noreferrer">NOAA station metadata ↗</a></div>}
    <p className="micro">Only provider timestamps and values are plotted. No interpolation, extrapolation or rainfall substitution. Available duration can be shorter than the selected period.</p>
  </dialog></>;
}

// Fetch the same consistent-series 48-hour history used by the compact observation cards.
function ForecastHistory({station,forecast,hours}:{station:Station;forecast:Forecast;hours:number}) {
  const [points,setPoints]=useState<Point[]>([]),[error,setError]=useState('');
  useEffect(()=>{let gone=false;setPoints([]);setError('');loadHistory(station.id,'00060',2,undefined,station.flow?.seriesId).then(r=>{if(!gone)setPoints(r.points)},e=>{if(!gone)setError('USGS history unavailable: '+e.message)});return()=>{gone=true}},[station.id,station.flow?.seriesId]);
  return <section><h3>Streamflow · observed & forecast</h3>{error&&<p role="status">{error}</p>}<Hydrograph series={[{name:'USGS observations · 48h',points,color:'#28778e'}]} forecast={forecast.flow} forecastHours={hours}/></section>;
}
