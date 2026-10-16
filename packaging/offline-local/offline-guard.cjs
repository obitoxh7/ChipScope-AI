// Process-level outbound safeguards. This is not an OS firewall.
const http=require('node:http'),https=require('node:https');
function allowed(value){const url=value instanceof URL?value:new URL(String(value));if(!['127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password)throw Error('Offline release refuses external network access');return url;}
function guard(original){return function(...args){const input=args[0];if(typeof input==='string'||input instanceof URL)allowed(input);else {const host=input.hostname||input.host||'localhost';if(!['127.0.0.1','::1','[::1]'].includes(host))throw Error('Offline release refuses external network access');}return original.apply(this,args);};}
http.request=guard(http.request);http.get=guard(http.get);https.request=()=>{throw Error('Offline release refuses HTTPS access');};https.get=https.request;
const originalFetch=globalThis.fetch;globalThis.fetch=function(input,...args){allowed(typeof input==='string'||input instanceof URL?input:input.url);return originalFetch.call(this,input,...args);};
