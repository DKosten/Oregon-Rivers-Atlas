import {test,expect} from '@playwright/test';
import {writeFile} from 'node:fs/promises';

test('actual NOAA browser CORS and exact station association',async({page},info)=>{
  test.skip(!process.env.VERIFY_NOAA_LIVE,'Explicit live verification; requires permitted NOAA network access.');
  await page.goto('./');
  const failures:{url:string;error:string|undefined}[]=[];
  page.on('requestfailed',r=>{if(r.url().includes('api.water.noaa.gov'))failures.push({url:r.url(),error:r.failure()?.errorText})});
  const usgs=await page.evaluate(async()=>{try{const r=await fetch('https://api.waterdata.usgs.gov/ogcapi/v1/collections/latest-continuous/items?f=json&monitoring_location_id=USGS-14305500&parameter_code=00060&limit=1');return {status:r.status,type:r.type}}catch(e){return {error:String(e)}}});
  const result=await page.evaluate(async()=>{
    const results:unknown[]=[];
    async function probe(path:string){const url='https://api.water.noaa.gov/nwps/v1'+path;try{const r=await fetch(url,{mode:'cors',credentials:'omit',headers:{Accept:'application/json'},signal:AbortSignal.timeout(20000)});const body=await r.text();results.push({url,status:r.status,type:r.type,body:body.slice(0,2000)});return r.ok?JSON.parse(body):null}catch(e){results.push({url,error:String(e)});return null}}
    const metadata=await probe('/gauges/14305500');
    if(metadata?.usgsId==='14305500'&&/^[A-Za-z0-9]{5}$/.test(metadata.lid)){
      await probe('/gauges/'+metadata.lid+'/stageflow');
      await probe('/gauges/'+metadata.lid+'/stageflow/forecast');
      if(/^[1-9]\d*$/.test(String(metadata.reachId)))await probe('/reaches/'+metadata.reachId+'/streamflow');
    }
    return results;
  });
  const evidence=JSON.stringify({checkedAt:new Date().toISOString(),usgs,results:result,failures},null,2);
  await writeFile(info.outputPath('noaa-browser-connectivity.json'),evidence);
  await info.attach('NOAA-browser-connectivity.json',{body:evidence,contentType:'application/json'});
  await expect(page.getByLabel('Select monitoring station')).toBeVisible({timeout:90000});
  await expect(page.locator('.observation-card').first().locator('path[data-source=usgs]')).toHaveCount(1,{timeout:60000});
  await expect(page.locator('.forecast-trigger')).not.toContainText('Checking');
  await page.screenshot({path:info.outputPath('live-observations-forecast-status.png'),fullPage:true});
  await page.locator('.forecast-trigger').click();await page.screenshot({path:info.outputPath('live-forecast-details.png'),fullPage:true});
  expect(usgs).toMatchObject({status:200,type:'cors'});
  expect(result[0]).toMatchObject({status:200,type:'cors'});
});
