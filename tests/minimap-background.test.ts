import assert from 'node:assert/strict';
import test from 'node:test';
import { MinimapBackground, type MinimapBackgroundKey } from '../src/lib/minimapBackground';
function fixture(){let renders=0,blits=0;const context={} as CanvasRenderingContext2D,canvas={width:0,height:0,getContext:()=>context} as unknown as HTMLCanvasElement,target={drawImage:()=>blits++} as unknown as CanvasRenderingContext2D,cache=new MinimapBackground(()=>canvas),key:MinimapBackgroundKey={coordinates:[],bounds:{},width:150,height:150,dpr:1},paint=()=>renders++;return {cache,key,target,paint,counts:()=>({renders,blits}),canvas};}
test('reuses static minimap pixels across live viewport changes and leaves caller geometry untouched',()=>{
  const f=fixture(),before={...f.key};assert.ok(f.cache.paint(f.target,f.key,f.paint));for(let panOrZoom=0;panOrZoom<8;panOrZoom++)assert.ok(f.cache.paint(f.target,{...f.key},f.paint));assert.deepEqual(f.counts(),{renders:1,blits:9});assert.deepEqual(f.key,before);assert.equal(f.canvas.width*f.canvas.height*4,90000);
});
for(const change of ['coordinates','bounds','width','height','dpr'] as const)test(`invalidates minimap raster on ${change} change`,()=>{const f=fixture();f.cache.paint(f.target,f.key,f.paint);const key={...f.key};if(change==='coordinates'||change==='bounds')key[change]={};else key[change]++;assert.ok(f.cache.paint(f.target,key,f.paint));assert.equal(f.counts().renders,2);});
test('unsupported canvas/context and oversize surfaces return a safe direct-draw fallback',()=>{
  const f=fixture();for(const create of [()=>{throw Error('Unsupported');},()=>({getContext:()=>null} as unknown as HTMLCanvasElement)])assert.equal(new MinimapBackground(create).paint(f.target,f.key,f.paint),false);
  for(const key of [{...f.key,width:100000},{...f.key,height:0},{...f.key,dpr:NaN}])assert.equal(f.cache.paint(f.target,key,f.paint),false);assert.equal(f.counts().renders,0);
});
