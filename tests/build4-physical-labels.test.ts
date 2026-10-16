import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PhysicalExplorer } from '../src/components/PhysicalExplorer';

test('unassessed placement severity and absent layer stay unknown in the rendered inspector',()=>{
  const html=renderToStaticMarkup(React.createElement(PhysicalExplorer,{coordinates:[{id:'u',type:'PLACEMENT',point:[1,2],source:'REAL_COORDINATE',description:'synthetic.def line 4'}],selectedHotspotIds:['u'],onAction:()=>{},readOnly:true}));
  assert.match(html,/UNASSESSED/);assert.match(html,/Unavailable/);assert.doesNotMatch(html,/>MEDIUM</);assert.doesNotMatch(html,/>Base</);assert.match(html,/synthetic.def line 4/);assert.match(html,/REAL_COORDINATE/);
});
test('an explicitly reported severity and layer survive unchanged',()=>{
  const html=renderToStaticMarkup(React.createElement(PhysicalExplorer,{coordinates:[{id:'h',type:'CONGESTION',bbox:[1,2,3,4],source:'REAL_COORDINATE',severity:'HIGH',layer:'M2',description:'synthetic.rpt line 9'}],selectedHotspotIds:['h'],onAction:()=>{},readOnly:true}));
  assert.match(html,/>HIGH</);assert.match(html,/>M2</);assert.doesNotMatch(html,/UNASSESSED/);assert.match(html,/synthetic.rpt line 9/);
});
