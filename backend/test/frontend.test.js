const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {JSDOM}=require('jsdom');
const root=resolve(__dirname,'../../frontend');
const tick=()=>new Promise(r=>setTimeout(r,10));
function page(name) {return new JSDOM(readFileSync(resolve(root,name+'.html'),'utf8'),{url:'http://localhost:8080/'+name+'.html',runScripts:'outside-only'});}
function script(dom,name){dom.window.eval(readFileSync(resolve(root,'js',name+'.js'),'utf8'));}
test('all pages have local scripts, CSP, navigation and accessible message region',()=>{
  for(const name of ['index','route','login','register','admin']){
    const dom=page(name), d=dom.window.document;
    assert.equal(d.documentElement.lang,'en');assert.ok(d.querySelector('nav[aria-label]'));assert.ok(d.querySelector('#message[role="status"]'));
    assert.match(d.querySelector('meta[http-equiv="Content-Security-Policy"]').content,/script-src 'self'/);
    for(const s of d.querySelectorAll('script')){assert.ok(s.src.startsWith('http://localhost:8080/'));readFileSync(resolve(root,s.getAttribute('src')));assert.equal(s.textContent,'');}
    for(const link of d.querySelectorAll('link[rel="stylesheet"]'))readFileSync(resolve(root,link.getAttribute('href')));
    dom.window.close();
  }
});
test('API helper attaches bearer token, serializes JSON, handles 204 and preserves API error',async()=>{
  const dom=page('login'),w=dom.window;w.Headers=Headers;w.API_URL='http://localhost:3000';w.sessionStorage.setItem('token','test-token');let call;
  w.fetch=async(url,options)=>{call={url,options};return{ok:true,status:204};};script(dom,'api');
  assert.equal(await w.apiRequest('/api/auth/logout',{method:'POST',body:{}}),null);
  assert.equal(call.options.headers.get('Authorization'),'Bearer test-token');assert.equal(call.options.body,'{}');
  w.fetch=async()=>({ok:false,status:400,json:async()=>({error:{code:'INVALID_INPUT',message:'Choose a valid name.'}})});
  await assert.rejects(w.apiRequest('/api/stops'),e=>e.status===400 && e.code==='INVALID_INPUT' && e.message==='Choose a valid name.');dom.window.close();
});
test('route search renders hostile API strings as text and handles empty result',async()=>{
  const dom=page('index'),w=dom.window;let paths=[];
  w.apiRequest=async p=>{paths.push(p);return [{routeId:'route-1',name:'<img src=x onerror=alert(1)>',description:'<script>bad()</script>',stops:[]}];};script(dom,'routes');await tick();
  const results=w.document.getElementById('routes');assert.equal(results.querySelector('img'),null);assert.equal(results.querySelector('script'),null);assert.ok(results.textContent.includes('<img'));
  w.apiRequest=async p=>{paths.push(p);return [];};w.document.getElementById('q').value='a & b';w.document.getElementById('search').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();
  assert.equal(paths.at(-1),'/api/routes?q=a%20%26%20b');assert.equal(results.children.length,0);assert.match(w.document.getElementById('message').textContent,/No routes/);dom.window.close();
});
test('registration validates password before API call and displays success/errors',async()=>{
  const dom=page('register'),w=dom.window;let calls=0;w.apiRequest=async()=>{calls++;return{};};script(dom,'auth');
  const form=w.document.querySelector('form');form.elements.name.value='Student';form.elements.email.value='test@example.test';form.elements.password.value='abcdefghijk';
  form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.equal(calls,0);assert.match(w.document.getElementById('message').textContent,/digit/);
  form.elements.password.value='Example12345';form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.equal(calls,1);assert.match(w.document.getElementById('message').textContent,/Account created/);assert.equal(form.querySelector('button').disabled,false);dom.window.close();
});
test('admin page denies student and permits route creation for admin',async()=>{
  let dom=page('admin'),w=dom.window;w.sessionStorage.setItem('token','test');w.apiRequest=async()=>({role:'student'});script(dom,'admin');await tick();
  assert.equal(w.document.getElementById('admin-content').hidden,true);assert.match(w.document.getElementById('message').textContent,/Only administrators/);dom.window.close();
  dom=page('admin');w=dom.window;w.sessionStorage.setItem('token','test');let saved;
  w.apiRequest=async(path,options)=>{
    if(path==='/api/auth/me')return{role:'admin'};
    if(options?.method==='POST'){saved=options.body;return{routeId:'r1',...saved,stops:[]};}
    return path==='/api/routes' && saved?[{routeId:'r1',...saved,stops:[]}]:[];
  };script(dom,'admin');await tick();assert.equal(w.document.getElementById('admin-content').hidden,false);
  const form=w.document.getElementById('route-form');form.elements.name.value='Campus Loop';form.elements.description.value='Campus shuttle';form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();
  assert.equal(saved.name,'Campus Loop');assert.equal(w.document.getElementById('route-select').value,'r1');assert.match(w.document.getElementById('message').textContent,/Route saved/);dom.window.close();
});
test('map uses real OSM tiles with attribution and safe popup text',()=>{
  const dom=page('route'),w=dom.window;
  const calls={markers:[],positions:[]};
  const map={setView(){},fitBounds(){},remove(){}};
  w.L={
    map:()=>map,
    tileLayer:(url,options)=>{calls.url=url;calls.options=options;return{addTo:()=>({on(){}})};},
    marker:position=>({addTo:()=>({bindPopup:label=>{calls.markers.push(label);calls.positions.push(position);}})}),
    polyline:positions=>({addTo:()=>{calls.line=positions;}}),
    latLngBounds:positions=>positions
  };
  script(dom,'stops-map');
  w.showStopsMap('map',[{name:'<img src=x onerror=alert(1)>',lat:30,lng:31},{name:'Library',lat:30.1,lng:31.1}],true);
  assert.equal(calls.url,'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  assert.match(calls.options.attribution,/OpenStreetMap contributors/);
  assert.equal(calls.markers[0].querySelector('img'),null);assert.ok(calls.markers[0].textContent.includes('<img'));
  assert.equal(calls.line.length,2);dom.window.close();
});
