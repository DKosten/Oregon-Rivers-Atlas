import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {NWPS,fetchForecast,forecastStatus,windowPoints,HOUR} from '../src/lib/forecast.ts';

// Explicit maintainer audit, never part of the application's startup or Pages build.
// Node >=22.18; use the environment's normal HTTPS proxy where required.
const inventory=JSON.parse(await readFile(new URL('../public/data/rivers/station-inventory.json',import.meta.url),'utf8'));
const all=process.argv.includes('--all');
const priority=['14305500','14306500','14162500','14183000','14187500','14092500','14372300'];
const stations=inventory.stations.filter(s=>all||priority.includes(s.stationId));
const report={checkedAt:new Date().toISOString(),inventoryAsOf:inventory.asOf,totalInventory:inventory.stations.length,scope:all?'entire committed inventory':'seven requested representative gauges',official:null,nwmOnly:null,withoutVerifiedForecast:null,unassessed:stations.length,preflight:null,results:[]};
try {
  const r=await fetch(NWPS+'/gauges/14305500',{headers:{Accept:'application/json'},signal:AbortSignal.timeout(20000)});
  report.preflight={url:r.url,status:r.status,body:r.ok?undefined:(await r.text()).slice(0,1000)};
  if(!r.ok)throw Error('NOAA preflight HTTP '+r.status);
} catch(e) {
  report.preflight={...report.preflight,error:e.message,cause:e.cause?.message};
  await save();process.exitCode=1;
  console.error('NOAA preflight failed; coverage counts are unknown. No station matching or absence is inferred.');
}
if(!process.exitCode){
  let next=0,stopped=false;
  async function worker(){while(!stopped&&next<stations.length){const s=stations[next++];try {
    const f=await fetchForecast(s.stationId),flow=forecastStatus(f.flow),stage=forecastStatus(f.stage);
    report.results.push({stationId:s.stationId,name:s.name,lid:f.lid,reachId:f.reachId,official:stage==='current'||flow==='current'&&f.flow.kind==='rfc',nwm:flow==='current'&&f.flow.kind==='nwm',flowStatus:flow,stageStatus:stage,flowSource:f.flow?.source,flowIssuedAt:f.flow?.issuedAt,validThrough:f.flow?.points.at(-1)?.time,durationHours:f.flow?.points.length?Math.max(0,(Date.parse(f.flow.points.at(-1).time)-Date.now())/HOUR):0,flowPoints:windowPoints(f.flow,168).length,metadataURL:f.metadataURL,hydrographURL:f.hydrographURL,notes:f.notes});
  }catch(e){report.results.push({stationId:s.stationId,name:s.name,error:e.message,unassessed:true});if(e.status===429||e instanceof TypeError||e.name==='TimeoutError')stopped=true;}}}
  await Promise.all([worker(),worker()]);
  report.unassessed=stations.length-report.results.filter(s=>!s.unassessed).length;
  report.official=report.results.filter(s=>s.official).length;
  report.nwmOnly=report.results.filter(s=>s.nwm&&!s.official).length;
  report.withoutVerifiedForecast=report.results.filter(s=>!s.unassessed&&!s.official&&!s.nwm).length;
  await save();if(report.unassessed)process.exitCode=1;
}
async function save(){await mkdir('test-results',{recursive:true});await writeFile('test-results/noaa-coverage.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));}
