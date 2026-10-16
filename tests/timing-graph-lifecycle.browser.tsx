import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import * as d3 from 'd3';
import { TimingGraphExplorer } from '../src/components/TimingGraphExplorer';

const path = { id:'synthetic-path', startpoint:'launch', endpoint:'capture', slack:'-0.1ns', depth:2, group:'synthetic', action:'Synthetic lifecycle fixture only',
  pathElements:[{pin:'launch',type:'Launch Endpoint',incr:0,path:0},{pin:'capture',type:'Capture Endpoint',incr:0.1,path:0.1}] };

export function lifecycleProbe(startTimer = false) {
  const host=document.createElement('div');host.style.cssText='width:800px;height:600px';document.body.append(host);
  const root=createRoot(host);const select=()=>{};
  flushSync(()=>root.render(<TimingGraphExplorer paths={[path]} filter="" onSelectPath={select} onSelectHotspot={select} />));
  const svg=host.querySelector('svg.cursor-grab') as SVGSVGElement;
  if(!svg)throw Error('Missing actual graph SVG');
  const scheduled=Object.keys((svg as any).__transition || {}).length;
  const dimensions={width:svg.getAttribute('width'),height:svg.getAttribute('height'),widthLength:svg.width.baseVal.valueAsString,heightLength:svg.height.baseVal.valueAsString};
  if(startTimer)d3.timerFlush();
  flushSync(()=>root.unmount());
  const pending=Object.keys((svg as any).__transition || {}).length;
  let thrown:string|null=null;let stack:string|undefined;
  try { d3.timerFlush(); } catch(error){thrown=String(error);stack=(error as Error).stack;}
  // Drain only this synthetic test's remaining timer if the unfixed component
  // failed; never suppress errors in the application verification.
  d3.select(svg).interrupt();host.remove();
  return {startTimer,scheduled,pending,connected:svg.isConnected,dimensions,thrown,stack};
}
(window as any).timingGraphLifecycleProbe=lifecycleProbe;

export async function controlsProbe() {
  const host=document.createElement('div');host.style.cssText='width:800px;height:600px';document.body.append(host);
  const root=createRoot(host);const select=()=>{};
  flushSync(()=>root.render(<TimingGraphExplorer paths={[path]} filter="" onSelectPath={select} onSelectHotspot={select} />));
  const svg=host.querySelector('svg.cursor-grab') as SVGSVGElement;
  const pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
  const scale=()=>((svg as any).__zoom as d3.ZoomTransform).k;
  const click=(name:string)=>{const b=host.querySelector('button:has(svg.lucide-'+name+')') as HTMLButtonElement;if(!b)throw Error('Missing '+name);b.click();};
  await pause(900);const initial=scale();click('zoom-in');await pause(400);const zoomIn=scale();
  click('zoom-out');await pause(400);const zoomOut=scale();click('maximize-2');await pause(600);const centered=scale();
  const shape=()=>[...svg.querySelectorAll('foreignObject')].map(n=>({x:n.getAttribute('x'),y:n.getAttribute('y'),width:n.getAttribute('width'),height:n.getAttribute('height')}));
  const before=shape();host.style.width='1000px';await pause(900);const after=shape();const resized=scale();
  flushSync(()=>root.unmount());const pending=Object.keys((svg as any).__transition || {}).length;d3.timerFlush();host.remove();
  return {initial,zoomIn,zoomOut,centered,resized,before,after,pending};
}
(window as any).timingGraphControlsProbe=controlsProbe;
