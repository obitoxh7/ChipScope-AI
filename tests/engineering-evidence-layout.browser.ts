import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer';
import { privateReportDirectory } from '../server/privateReportDirectory';

const audit = '.verification/layout-20261011/';
const stage = process.argv[2] || 'before';
const diagnostic = stage.startsWith('before');
const origin = 'http://127.0.0.1:43129';
const profile = resolve(audit+'private-profile');
const storage = join(profile,'ChipScopeAI/report-store-v1');
for (const installation of readdirSync(storage)) privateReportDirectory(join(storage,installation));
let server: ReturnType<typeof spawn> | undefined;
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;
const logs:string[]=[];
const errors:string[]=[];
const external:string[]=[];
const results:unknown[]=[];
async function start() {
  server=spawn(process.execPath,['--import','tsx','server.ts'],{shell:false,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,
    AUTH_MODE:'local',HOST:'127.0.0.1',PORT:'43129',APP_URL:origin,NODE_ENV:'development',ENABLE_EXTERNAL_AI:'false',DISABLE_HMR:'true',LOCALAPPDATA:profile,
    NODE_OPTIONS:'--require '+JSON.stringify(resolve('.verification/real-capture-product-20261010/offline.cjs')),
    npm_config_offline:'true',npm_config_update_notifier:'false',NO_UPDATE_NOTIFIER:'1'}});
  server.stdout!.on('data',b=>logs.push(b.toString()));server.stderr!.on('data',b=>logs.push(b.toString()));
  for(let i=0;i<80;i++) {
    if(server.exitCode!==null)throw Error('Application exited: '+logs.join(''));
    try { const r=await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)});if(r.ok){const h=await r.json();assert.equal(h.authentication,'local');assert.equal(h.externalAI,false);return;} }catch{}
    await new Promise(r=>setTimeout(r,500));
  }
  throw Error('Application readiness deadline');
}
async function main() {
  await start();
  browser=await puppeteer.launch({headless:true,pipe:true,args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
  const page=await browser.newPage();await page.setRequestInterception(true);
  // tsx preserves nested function names with this helper when serializing callbacks.
  await page.evaluateOnNewDocument('globalThis.__name = (fn) => fn');
  page.on('request',r=>{if(new URL(r.url()).origin!==origin&&!/^(data|blob):/.test(r.url())){external.push(r.url());void r.abort();}else void r.continue();});
  page.on('pageerror',e=>errors.push(String(e)));
  const pause=()=>new Promise(r=>setTimeout(r,900));
  const nav=async(label:string)=>page.evaluate(label=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent?.trim()===label);if(!b)throw Error('Missing navigation '+label);b.click();},label);
  const checkData=async()=>{
    await page.waitForFunction(()=>document.querySelector('[data-testid="imported-capture"]')?.textContent?.includes('11 congestion markers'),{timeout:150000});
    const text=await page.$eval('[data-testid="imported-capture"]',e=>e.textContent||'');
    for(const fact of ['301 timing paths','11 congestion markers','1213 resolved timing instances','21297 placed DEF instances','native path 226 (zero-based)','-0.5332ns','Geometric co-location only','_18070_','openroad-tr-line-17','27957','28079','ibex_core','phase2-ibex-grt1-20261002-run3'])assert.ok(text.includes(fact),fact);
  };
  const restore=async()=>{await nav('Report Explorer');await page.waitForSelector('[data-testid="restore-saved-capture"]');await page.click('[data-testid="restore-saved-capture"]');await checkData();};
  await page.setViewport({width:1491,height:900,deviceScaleFactor:1});await page.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});await page.waitForSelector('#realFileInput');await restore();
  const records=await(await fetch(origin+'/api/reports?limit=100')).json();assert.equal(records.records.length,3);
  for(const viewport of [{width:1491,height:900},{width:1024,height:900},{width:390,height:844}]) {
    await page.setViewport({...viewport,deviceScaleFactor:1});await pause();
    await page.evaluate(()=>{const c=document.querySelector('[data-testid="imported-capture"]')!;const details=[...c.querySelectorAll('details')];details.forEach(d=>d.open=false);(details[0] as HTMLDetailsElement).open=true;const p=c.querySelector('input[placeholder="Search physical coordinate..."]')!;p.scrollIntoView({block:'center'});});await pause();
    const measurement=await page.evaluate(()=>{
      const capture=document.querySelector('[data-testid="imported-capture"]')!;
      const search=capture.querySelector('input[placeholder="Search physical coordinate..."]')!;
      const panels=search.parentElement!.parentElement!.parentElement!.parentElement!;
      const physical=panels.parentElement!;const wrapper=physical.parentElement!;
      const save=document.querySelector('[aria-label="Save engineering run"]')!;
      const history=document.querySelector('[aria-label="Run history"]')!;
      const resolved=[...capture.querySelectorAll('details')].at(-1)!;
      const list=search.parentElement!.parentElement!.nextElementSibling!;
      const scroll=document.querySelector('[data-testid="engineering-workbench"]')!;
      const info=(e:Element)=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {rect:{x:r.x,y:r.y,width:r.width,height:r.height,top:r.top,bottom:r.bottom,right:r.right},display:s.display,position:s.position,height:s.height,minHeight:s.minHeight,overflow:s.overflow,overflowX:s.overflowX,overflowY:s.overflowY,zIndex:s.zIndex,clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight,scrollTop:e.scrollTop};};
      return {viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio,visualScale:visualViewport?.scale},pageScroll:{x:scrollX,y:scrollY},scroll:info(scroll),capture:info(capture),wrapper:info(wrapper),physical:info(physical),panels:info(panels),list:info(list),resolved:info(resolved),save:info(save),history:info(history),panelsEscapeWrapper:panels.getBoundingClientRect().bottom>wrapper.getBoundingClientRect().bottom+1,panelsIntersectSave:panels.getBoundingClientRect().bottom>save.getBoundingClientRect().top,workbenchHorizontalOverflow:scroll.scrollWidth>scroll.clientWidth+1,pageHorizontalOverflow:document.documentElement.scrollWidth>innerWidth+1};
    });
    results.push(measurement);console.log('LAYOUT',viewport.width,JSON.stringify(measurement));
    await page.screenshot({path:audit+stage+'-'+viewport.width+'.png'});
    if(!diagnostic){assert.equal(measurement.panelsEscapeWrapper,false);assert.equal(measurement.panelsIntersectSave,false);assert.equal(measurement.workbenchHorizontalOverflow,false);assert.equal(measurement.pageHorizontalOverflow,false);}
    if(!diagnostic) {
      const search='[data-testid="imported-capture"] input[placeholder="Search physical coordinate..."]';
      await page.click(search);await page.keyboard.type('openroad-phase2-placement.def');
      const selection=await page.evaluate(()=>{
        const input=document.querySelector('[data-testid="imported-capture"] input[placeholder="Search physical coordinate..."]')!;
        const list=input.parentElement!.parentElement!.nextElementSibling!;
        list.scrollTop=5000;
        const buttons=[...list.querySelectorAll('button')];
        const longest=buttons.reduce((a,b)=>(b.textContent||'').length>(a.textContent||'').length?b:a);
        longest.focus();return {count:buttons.length,text:longest.textContent,scrollTop:list.scrollTop,focus:document.activeElement?.tagName};
      });
      assert.equal(selection.count,1213);assert.equal(selection.focus,'BUTTON');await page.keyboard.press('Enter');await pause();
      const inspector=await page.evaluate(()=>{
        const input=document.querySelector('[data-testid="imported-capture"] input[placeholder="Search physical coordinate..."]')!;
        const inspector=input.parentElement!.parentElement!.parentElement!.nextElementSibling!;
        return {text:inspector.textContent,width:inspector.clientWidth,scrollWidth:inspector.scrollWidth,body:inspector.firstElementChild?.clientHeight,scrollHeight:inspector.firstElementChild?.scrollHeight};
      });
      assert.ok(inspector.text?.includes('Identifier & Context'));assert.ok(inspector.text?.includes('openroad-phase2-placement.def'));assert.ok(inspector.scrollWidth<=inspector.width+1);
      await page.evaluate(()=>{const input=document.querySelector('[data-testid="imported-capture"] input[placeholder="Search physical coordinate..."]')!;input.parentElement!.parentElement!.parentElement!.nextElementSibling!.scrollIntoView({block:'center'});});await pause();
      await page.screenshot({path:audit+stage+'-'+viewport.width+'-selection.png'});
      await page.click(search);await page.keyboard.down('Control');await page.keyboard.press('KeyA');await page.keyboard.up('Control');await page.keyboard.press('Backspace');
      const physical='[data-testid="imported-capture"]';
      await page.click(physical+' button[title="Fit to Screen"]');await pause();
      const canvas=await page.evaluate(()=>{
        const c=document.querySelector('[data-testid="imported-capture"] canvas.absolute')!;
        const r=c.getBoundingClientRect(),p=c.parentElement!.getBoundingClientRect();
        return {x:r.x,y:r.y,width:r.width,height:r.height,parentWidth:p.width,parentHeight:p.height};
      });
      assert.ok(Math.abs(canvas.width-canvas.parentWidth)<=1);assert.ok(Math.abs(canvas.height-canvas.parentHeight)<=1);
      const status=async()=>page.$eval(physical,e=>[...e.querySelectorAll('span')].find(s=>s.textContent?.startsWith('Zoom:'))?.textContent||'');
      const initial=await status();await page.click(physical+' button[title="Zoom In"]');await pause();const zoomed=await status();assert.notEqual(zoomed,initial);
      await page.click(physical+' button[title="Zoom Out"]');await pause();assert.notEqual(await status(),zoomed);
      const surface=await page.$(physical+' canvas.absolute');assert.ok(surface);await surface.scrollIntoView();await pause();
      const box=await surface.boundingBox();assert.ok(box);
      const beforePan=await page.$eval(physical+' canvas.absolute',e=>(e as HTMLCanvasElement).toDataURL());
      await page.mouse.move(box.x+box.width*.6,box.y+box.height*.65);await page.mouse.down();await page.mouse.move(box.x+box.width*.6+20,box.y+box.height*.65+20,{steps:4});await page.mouse.up();await pause();
      const afterPan=await page.$eval(physical+' canvas.absolute',e=>(e as HTMLCanvasElement).toDataURL());assert.notEqual(afterPan,beforePan);
      await page.evaluate(()=>{
        const c=document.querySelector('[data-testid="imported-capture"]')!;const d=[...c.querySelectorAll('details')].at(-1)!;d.open=true;d.scrollIntoView({block:'center'});const ul=d.querySelector('ul')!;ul.scrollTop=1000;
      });await pause();
      const expanded=await page.evaluate(()=>{
        const c=document.querySelector('[data-testid="imported-capture"]')!,d=[...c.querySelectorAll('details')].at(-1)!,ul=d.querySelector('ul')!,save=document.querySelector('[aria-label="Save engineering run"]')!;
        return {identities:ul.children.length,listHeight:ul.clientHeight,listScroll:ul.scrollTop,horizontalOverflow:ul.scrollWidth>ul.clientWidth+1,afterResolved:save.getBoundingClientRect().top>=d.getBoundingClientRect().bottom};
      });assert.ok(expanded.identities>=1213);assert.ok(expanded.listScroll>0);assert.equal(expanded.horizontalOverflow,false);assert.equal(expanded.afterResolved,true);
      await page.$eval('[aria-label="Save engineering run"]',e=>e.scrollIntoView({block:'center'}));await pause();
      assert.equal(await page.$eval('[aria-label="Save engineering run"] button',e=>(e as HTMLButtonElement).disabled),true);
      await page.focus('[aria-label="Run label"]');await page.keyboard.down('Control');await page.keyboard.press('KeyA');await page.keyboard.up('Control');await page.keyboard.type('Layout acceptance only');assert.equal(await page.$eval('[aria-label="Run label"]',e=>(e as HTMLInputElement).value),'Layout acceptance only');
      const chooserPromise=page.waitForFileChooser();await page.evaluate(()=>{[...document.querySelectorAll('[aria-label="Save engineering run"] button')].find(b=>b.textContent==='Import memory')!.scrollIntoView({block:'center'});});
      await page.click('[aria-label="Save engineering run"] button:last-of-type');const chooser=await chooserPromise;await chooser.cancel();
      await page.focus('[aria-label="Selected engineering run"]');assert.equal(await page.$eval('[aria-label="Selected engineering run"]',e=>(e as HTMLSelectElement).options.length),1);
      await page.screenshot({path:audit+stage+'-'+viewport.width+'-save-history.png'});
      results.push({viewport,selection,inspector,canvas,expanded,zoom:{initial,zoomed},panChanged:true,saveDisabledForSpatialCapture:true,memoryImportChooserCancelled:true});
      await checkData();
      if(viewport.width===390) {
        for(const label of ['Report Explorer','Engineering Evidence']) {
          await page.evaluate(label=>{const b=[...document.querySelectorAll<HTMLButtonElement>('aside button')].find(b=>b.textContent?.trim()===label);if(!b)throw Error('Missing navigation '+label);b.focus();},label);
          const visible=await page.evaluate(()=>{const b=document.activeElement!,a=b.closest('aside')!,r=b.getBoundingClientRect(),ar=a.getBoundingClientRect();return r.top>=ar.top&&r.bottom<=ar.bottom;});assert.equal(visible,true);
          await page.keyboard.press('Enter');await pause();
        }
        await checkData();results.push({mobileKeyboardNavigation:true});
      }
    }
  }
  if(!diagnostic) {
    await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('#realFileInput');await restore();
    assert.deepEqual(await(await fetch(origin+'/api/reports?limit=100')).json(),records);
    await page.setViewport({width:1491,height:900});
    await nav('Executive Dashboard');await page.waitForSelector('svg.cursor-grab');await nav('Report Explorer');await pause();await nav('Engineering Evidence');await checkData();
    await checkData();
  }
  assert.equal(errors.length,0);assert.equal(external.length,0);
  writeFileSync(audit+stage+'-result.json',JSON.stringify({stage,results,errors,external,recordsIdentical:true,backendPid:server?.pid},null,2),{flag:'wx'});
}
main().catch(e=>{console.error(e);writeFileSync(audit+stage+'-failure.json',JSON.stringify({error:String(e),stack:e.stack,results},null,2),{flag:'wx'});process.exitCode=1;}).finally(async()=>{await browser?.close();if(server&&server.exitCode===null){const exit=once(server,'exit');server.kill();await exit;}writeFileSync(audit+stage+'-server.log',logs.join(''),{flag:'wx'});});
