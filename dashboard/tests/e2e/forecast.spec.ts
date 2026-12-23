import {test,expect,type Page} from '@playwright/test';

// Deterministic API contract scenarios only. These values are not NOAA observations
// and are never bundled with the dashboard. Screenshots carry a visible test label.
const stations=[['14305500','SILETZ RIVER AT SILETZ, OR'],['14306500','ALSEA RIVER NEAR TIDEWATER, OR'],['14162500','MCKENZIE RIVER NEAR VIDA, OR'],['14183000','NORTH SANTIAM RIVER AT MEHAMA, OR'],['14187500','SOUTH SANTIAM RIVER AT WATERLOO, OR'],['14092500','DESCHUTES RIVER NEAR MADRAS, OR'],['14372300','ROGUE RIVER NEAR AGNESS, OR']];
async function fixtures(page:Page) {
  const now=Date.now(),iso=(h:number)=>new Date(now+h*3600000).toISOString(),requests:string[]=[];
  await page.route('https://api.waterdata.usgs.gov/**',async route=>{
    const url=new URL(route.request().url()),code=url.searchParams.get('parameter_code')||'00060',id=url.searchParams.get('monitoring_location_id')?.replace('USGS-',''),history=url.pathname.includes('/continuous/');
    const unit=code==='00060'?'ft^3/s':code==='00065'?'ft':'degC';
    const selected=stations.filter(s=>!id||s[0]===id);
    const features=url.pathname.includes('/monitoring-locations/')?stations.map(([id,name],i)=>({id:'USGS-'+id,properties:{monitoring_location_name:name,state_code:'41'},geometry:{type:'Point',coordinates:[-123.88+i*.1,44.71]}})):
      ['00060','00065','00010','00020'].includes(code)?selected.flatMap(([id])=>Array.from({length:history?49:1},(_,i)=>({properties:{monitoring_location_id:'USGS-'+id,parameter_code:code,time:iso(history?i-48:0),value:code==='00060'?1000+i*3:code==='00065'?3+i*.01:12,unit_of_measure:unit,time_series_id:'test-'+code,approval_status:'Provisional'}}))):[];
    await route.fulfill({json:{type:'FeatureCollection',features}});
  });
  await page.route('https://api.open-meteo.com/**',route=>route.fulfill({json:{current:{time:iso(0),temperature_2m:10,cloud_cover:50,wind_speed_10m:3,wind_direction_10m:90,weather_code:3,precipitation:0},current_units:{temperature_2m:'°C',cloud_cover:'%',wind_speed_10m:'mp/h',wind_direction_10m:'°',precipitation:'mm'}}}));
  await page.route('https://apps.fs.usda.gov/**',route=>route.fulfill({json:{features:[]}}));
  // Do not substitute fabricated map tiles. Unavailable basemaps remain unavailable.
  await page.route('https://tile.openstreetmap.org/**',route=>route.abort());
  await page.route('https://api.water.noaa.gov/**',async route=>{
    const path=new URL(route.request().url()).pathname;requests.push(path);
    const id=path.split('/').at(-1)!;
    if(path.includes('/reaches/'))return route.fulfill({json:{reach:{reachId:888},mediumRange:{mean:{referenceTime:iso(-1),units:'cfs',data:Array.from({length:169},(_,h)=>({validTime:iso(h),flow:2000-h*5}))}}}});
    if(path.includes('/stageflow/forecast')) {
      const lid=path.split('/')[4];
      if(lid==='TST02')return route.fulfill({json:{issuedTime:iso(-1),data:[]}});
      const points=Array.from({length:169},(_,h)=>({validTime:iso(h),primary:3+h*.01,secondary:lid==='TST04'&&h===12?null:1+h*.01}));
      return route.fulfill({json:{issuedTime:lid==='TST05'?iso(-25):iso(-1),primaryName:'Stage',primaryUnits:'ft',secondaryName:'Flow',secondaryUnits:'kcfs',data:points}});
    }
    const index=stations.findIndex(s=>s[0]===id);
    if(id==='14372300')return route.fulfill({status:503,json:{error:'Test provider outage'}});
    return route.fulfill({json:{lid:'TST0'+(index+1),usgsId:id==='14162500'?'99999999':id,reachId:id==='14306500'?888:undefined}});
  });
  await page.addInitScript(()=>localStorage.setItem('oregon-rivers:preferences:v1',JSON.stringify({'14305500':{min:1100,max:1400,temp:null,activity:'Rafting'}})));
  return requests;
}
async function labelScreenshot(page:Page) {
  await page.evaluate(()=>{
    const banner=document.createElement('div');banner.textContent='SYNTHETIC API FIXTURES · AUTOMATED UI TEST ONLY · NOT LIVE FORECAST VALUES';
    banner.style.cssText='position:fixed;top:0;left:0;right:0;z-index:99999;background:#7b3215;color:white;text-align:center;font:11px sans-serif;padding:5px;pointer-events:none';document.body.append(banner);
  });
}

test('forecast charts, exact association, fallback, filters and failure states',async({page},info)=>{
  const requests=await fixtures(page),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('./#page=overview&station=14305500');
  await expect(page.locator('.forecast-trigger')).toContainText('Forecast · rising');
  expect(requests).toHaveLength(2); // Only selected station, no statewide fan-out.
  const map=page.getByLabel('Interactive Oregon map'),baseline=(await map.boundingBox())!;
  await expect(page.locator('.observation-card').first().locator('path[data-source=noaa]')).toHaveCount(1);
  await expect(page.locator('.observation-card').nth(1).locator('path[data-source=noaa]')).toHaveCount(0); // datum gate
  await page.locator('.forecast-trigger').click();
  const dialog=page.getByRole('dialog',{name:'River forecast details'});
  await expect(dialog).toBeVisible();await expect(dialog).toContainText('Official NWS river forecast');
  await expect(dialog.locator('.forecast-summary>div')).toHaveCount(6);
  await expect(dialog).toContainText('Enters between');await expect(dialog).toContainText('first forecast 1,100 CFS');
  await expect(dialog.locator('path[data-source=noaa]')).toHaveCount(2);
  await expect(dialog.locator('.forecast-stage path[data-source=usgs]')).toHaveCount(0);
  await expect(dialog.getByLabel('Forecast period')).toHaveValue('72');
  await dialog.getByLabel('Forecast period').selectOption('168');
  await expect(dialog).toContainText('Available through');
  const chart=dialog.getByLabel('Hydrograph in CFS'),b=(await chart.boundingBox())!;
  await page.mouse.move(b.x+b.width*.75,b.y+b.height*.4);await expect(dialog.locator('.forecast-tooltip')).toBeVisible();
  await labelScreenshot(page);await page.screenshot({path:info.outputPath('forecast-desktop-fixture.png'),fullPage:true});
  await dialog.getByLabel('Forecast period').selectOption('72');
  await page.keyboard.press('Escape');await expect(dialog).not.toBeVisible();
  const after=(await map.boundingBox())!;expect(after.width*after.height).toEqual(baseline.width*baseline.height);
  await page.getByLabel('Expand feature details').click();
  await expect(page.locator('.feature-expanded .chart-panel path[data-source=noaa]')).toHaveCount(1);
  await page.getByLabel('Collapse feature details').click();
  await page.getByText('River forecasts',{exact:true}).click();
  await page.getByLabel('Forecast filter',{exact:true}).selectOption('entering');
  await expect(page.locator('.result-count')).toContainText('1 of 7');expect(requests).toHaveLength(2);
  await page.getByLabel('Forecast filter',{exact:true}).selectOption('all');
  await page.getByLabel('Select monitoring station').selectOption('14306500');
  await expect(page.locator('.forecast-trigger')).toContainText('Model · falling');
  await page.locator('.forecast-trigger').click();await expect(dialog).toContainText('Numerical model forecast');await expect(dialog).toContainText('medium-range ensemble mean');await page.keyboard.press('Escape');
  await page.getByLabel('Select monitoring station').selectOption('14162500');
  await expect(page.locator('.forecast-trigger')).toContainText('unavailable');await page.locator('.forecast-trigger').click();await expect(dialog).toContainText('No verified NOAA association');await page.keyboard.press('Escape');
  expect(requests.some(r=>r.includes('TST03/stageflow'))).toBeFalsy();
  await page.getByLabel('Select monitoring station').selectOption('14183000');await expect(page.locator('.forecast-trigger')).toContainText('available');
  const path=await page.locator('.observation-card').first().locator('path[data-source=noaa]').getAttribute('d');expect(path?.match(/M/g)?.length).toBe(2);
  await page.getByLabel('Select monitoring station').selectOption('14187500');await expect(page.locator('.forecast-trigger')).toContainText('stale');
  await page.getByLabel('Select monitoring station').selectOption('14092500');await expect(page.locator('.forecast-trigger')).toContainText('rising');
  await page.getByLabel('Select monitoring station').selectOption('14372300');await expect(page.locator('.forecast-trigger')).toContainText('unavailable');await page.locator('.forecast-trigger').click();await expect(dialog).toContainText('NOAA HTTP 503');await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/station=14372300/);
  const mapBox=(await map.boundingBox())!,beforeDrag=await page.locator('.all-rivers').getAttribute('transform');
  await page.mouse.move(mapBox.x+mapBox.width*.7,mapBox.y+mapBox.height*.5);await page.mouse.down();
  await page.mouse.move(mapBox.x+mapBox.width*.7+60,mapBox.y+mapBox.height*.5+25,{steps:8});await page.mouse.up();
  await expect(page.locator('.all-rivers')).not.toHaveAttribute('transform',beforeDrag!);
  const zoom=Number(await map.getAttribute('data-zoom'));await page.getByRole('button',{name:'Zoom in',exact:true}).click();await expect.poll(async()=>Number(await map.getAttribute('data-zoom'))).toBeGreaterThan(zoom);
  expect(errors).toEqual([]);
});

test('mobile forecast details stay within viewport and preserve map area',async({page},info)=>{
  await page.setViewportSize({width:390,height:844});await fixtures(page);
  await page.goto('./#page=overview&station=14305500');await expect(page.locator('.forecast-trigger')).toContainText('rising');
  const map=page.getByLabel('Interactive Oregon map'),before=(await map.boundingBox())!;
  await page.locator('.forecast-trigger').click();const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();
  const box=(await dialog.boundingBox())!;expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await labelScreenshot(page);await page.screenshot({path:info.outputPath('forecast-mobile-fixture.png'),fullPage:true});
  await page.getByLabel('Close forecast').click();expect((await map.boundingBox())!.height).toBe(before.height);
});

test('forecasts remain usable when USGS history fails',async({page})=>{
  await fixtures(page);
  await page.route('https://api.waterdata.usgs.gov/ogcapi/v1/collections/continuous/items?**',route=>route.abort());
  await page.goto('./#page=overview&station=14305500');await expect(page.locator('.forecast-trigger')).toContainText('rising');
  await expect(page.locator('.observation-card').first().locator('path[data-source=noaa]')).toHaveCount(1);
  await page.locator('.forecast-trigger').click();await expect(page.getByRole('dialog')).toContainText('USGS history unavailable');
  await expect(page.getByRole('dialog').locator('path[data-source=noaa]')).toHaveCount(2);
});

test('map area compared with the unchanged main build',async({browser})=>{
  test.skip(!process.env.ATLAS_BASELINE_URL,'Optional comparison against a separately built main checkout.');
  for(const viewport of [{width:1440,height:1050},{width:1366,height:900},{width:800,height:900},{width:390,height:844}]) {
    const baseline=await browser.newPage({viewport}),current=await browser.newPage({viewport});
    await fixtures(baseline);await fixtures(current);
    await baseline.goto(process.env.ATLAS_BASELINE_URL+'#page=overview&station=14305500');
    await current.goto('http://127.0.0.1:4173/Oregon-Rivers-Atlas/#page=overview&station=14305500');
    await expect(baseline.getByLabel('Select monitoring station')).toBeVisible();await expect(current.locator('.forecast-trigger')).toContainText('rising');
    const a=(await baseline.getByLabel('Interactive Oregon map').boundingBox())!,b=(await current.getByLabel('Interactive Oregon map').boundingBox())!;
    console.log('MAP_AREA',JSON.stringify({viewport,baseline:a,current:b}));
    expect(b.width*b.height).toBeGreaterThanOrEqual(a.width*a.height-1);
    await baseline.close();await current.close();
  }
});
