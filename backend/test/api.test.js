const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { db, T } = require('../db');
const { hashPassword, sha256 } = require('../services/auth');
const app = require('../app');
const originalSend = db.send;
const tables = new Map();
const keys = { [T.users]:['email'],[T.sessions]:['tokenHash'],[T.loginAttempts]:['subject','at'],[T.routes]:['routeId'],[T.stops]:['stopId'],[T.auditLog]:['day','at'] };
const table = name => { if (!tables.has(name)) tables.set(name,new Map()); return tables.get(name); };
const key = (name,item) => JSON.stringify(keys[name].map(k => item[k]));
const save = (name,item) => table(name).set(key(name,item),structuredClone(item));
function conditional() { const e=new Error('condition');e.name='ConditionalCheckFailedException';throw e; }
// A command-level fake, not an emulator: deployment/DynamoDB semantics need the live suite.
db.send = async command => {
  const p=command.input, name=command.constructor.name, t=table(p.TableName);
  if (name==='GetCommand') return { Item:structuredClone(t.get(key(p.TableName,p.Key))) };
  if (name==='PutCommand') { if (p.ConditionExpression && t.has(key(p.TableName,p.Item))) conditional(); save(p.TableName,p.Item);return {}; }
  if (name==='DeleteCommand') { t.delete(key(p.TableName,p.Key));return {}; }
  if (name==='ScanCommand') {
    const values=p.ExpressionAttributeValues || {};
    let items=[...t.values()];
    if (values[':active']) items=items.filter(x=>x.status==='active' && x.nameLower && x.nameLower.includes(values[':q']));
    else if (values[':n']) items=items.filter(x=>x.nameLower===values[':n']);
    return { Items:structuredClone(items) };
  }
  if (name==='QueryCommand') return { Items:[...t.values()].filter(x=>x.subject===p.ExpressionAttributeValues[':s'] && x.at>=p.ExpressionAttributeValues[':since']).slice(0,p.Limit) };
  if (name==='UpdateCommand') {
    const item=t.get(key(p.TableName,p.Key));if (!item) conditional();
    for (const [alias,field] of Object.entries(p.ExpressionAttributeNames)) if (alias!=='#pk') item[field]=p.ExpressionAttributeValues[':v'+alias.slice(2)];
    return { Attributes:structuredClone(item) };
  }
  if (name==='BatchGetCommand') return { Responses:Object.fromEntries(Object.entries(p.RequestItems).map(([name,body])=>[name,body.Keys.map(k=>table(name).get(key(name,k))).filter(Boolean)])) };
  if (name==='TransactWriteCommand') {
    const reasons=p.TransactItems.map(op=> {
      if (!op.Put) return { Code:'None' };
      const p=op.Put, old=table(p.TableName).get(key(p.TableName,p.Item));
      const v=p.ExpressionAttributeValues || {};
      const fail=v[':me'] !== undefined ? !!old && old.owner !== v[':me'] : v[':v'] !== undefined ? !old || (old.version !== undefined && old.version !== v[':v']) : !!old;
      return { Code:fail?'ConditionalCheckFailed':'None' };
    });
    if (reasons.some(r=>r.Code!=='None')) { const e=new Error('transaction');e.name='TransactionCanceledException';e.CancellationReasons=reasons;throw e; }
    for (const op of p.TransactItems) {
      if (op.Put) save(op.Put.TableName,op.Put.Item);
      else table(op.Delete.TableName).delete(key(op.Delete.TableName,op.Delete.Key));
    }
    return {};
  }
  throw new Error('Unexpected command '+name);
};
const adminToken='a'.repeat(64), studentToken='b'.repeat(64);
const auth=(r,admin=true)=>r.set('Authorization','Bearer '+(admin?adminToken:studentToken));
beforeEach(() => {
  tables.clear();
  for (const [role,token] of [['admin',adminToken],['student',studentToken]]) {
    save(T.users,{ email:role+'@example.test',userId:role,name:role,role });
    save(T.sessions,{ tokenHash:sha256(token),email:role+'@example.test',userId:role,expiresAt:Math.floor(Date.now()/1000)+7200 });
  }
});
after(()=>{db.send=originalSend;});
test('health, security headers, allowed and denied CORS, unknown routes', async()=>{
  const r=await request(app).get('/api/health').expect(200);
  assert.equal(r.body.status,'ok'); assert.equal(r.headers['x-frame-options'],'DENY'); assert.equal(r.headers['x-content-type-options'],'nosniff'); assert.ok(r.headers['content-security-policy']); assert.equal(r.headers['x-powered-by'],undefined);
  await request(app).options('/api/routes').set('Origin','http://localhost:8080').set('Access-Control-Request-Method','POST').expect('Access-Control-Allow-Origin','http://localhost:8080');
  const denied=await request(app).options('/api/routes').set('Origin','http://evil.example');assert.equal(denied.headers['access-control-allow-origin'],undefined);
  await request(app).get('/missing').expect(404);
});
test('register normalizes email, hashes password, ignores admin assignment and rejects duplicate',async()=>{
  const data={ name:'Student One',email:'STUDENT1@example.test',password:'Example12345',role:'admin' };
  const r=await request(app).post('/api/auth/register').send(data).expect(201);
  assert.equal(r.body.role,'student');assert.equal(r.body.passwordHash,undefined);
  const user=table(T.users).get(key(T.users,{ email:'student1@example.test' }));
  assert.match(user.passwordHash,/^[a-f0-9]{32}:[a-f0-9]{128}$/);
  await request(app).post('/api/auth/register').send(data).expect(409);
});
test('registration rejects missing, weak and invalid credentials',async()=>{
  for (const data of [{},{name:'OK',email:'bad',password:'Example12345'},{name:'OK',email:'a@b.test',password:'abcdefghijk'},{name:'<b></b>',email:'a@b.test',password:'Example12345'}]) await request(app).post('/api/auth/register').send(data).expect(400);
});
test('JSON enforcement, malformed JSON, oversized bodies, and error shape',async()=>{
  await request(app).post('/api/auth/register').type('text').send('bad').expect(415);
  await request(app).post('/api/auth/register').type('json').send('{').expect(400);
  const r=await request(app).post('/api/auth/register').send({ x:'a'.repeat(20000) }).expect(413);
  assert.equal(typeof r.body.error.code,'string');assert.equal(r.body.stack,undefined);
});
test('login stores only token hash; me uses live role; logout invalidates',async()=>{
  save(T.users,{email:'user@example.test',userId:'u1',name:'User',role:'student',passwordHash:await hashPassword('Example12345')});
  const r=await request(app).post('/api/auth/login').send({email:'USER@example.test',password:'Example12345'}).expect(200);
  const stored=table(T.sessions).get(key(T.sessions,{tokenHash:sha256(r.body.token)}));
  assert.ok(stored);assert.equal(stored.token,undefined);assert.equal(r.body.user.passwordHash,undefined);
  await request(app).get('/api/auth/me').set('Authorization','Bearer '+r.body.token).expect(200);
  await request(app).post('/api/auth/logout').set('Authorization','Bearer '+r.body.token).send({}).expect(204);
  await request(app).get('/api/auth/me').set('Authorization','Bearer '+r.body.token).expect(401);
});
test('missing, malformed, expired sessions and changed roles are enforced',async()=>{
  await request(app).get('/api/auth/me').expect(401);
  await request(app).get('/api/auth/me').set('Authorization','Bearer garbage').expect(401);
  const user=table(T.users).get(key(T.users,{email:'admin@example.test'}));user.role='student';
  await auth(request(app).post('/api/routes')).send({name:'Campus Loop'}).expect(403);
  table(T.sessions).get(key(T.sessions,{tokenHash:sha256(adminToken)})).expiresAt=Math.floor(Date.now()/1000);
  await auth(request(app).get('/api/auth/me')).expect(401);
});
test('sixth failed login blocked despite spoofed forwarding headers',async()=>{
  for (let i=0;i<5;i++) await request(app).post('/api/auth/login').set('X-Forwarded-For','192.0.2.'+i).send({email:'missing@example.test',password:'Wrong12345'}).expect(401);
  await request(app).post('/api/auth/login').set('X-Forwarded-For','203.0.113.9').send({email:'other@example.test',password:'Wrong12345'}).expect(429);
});
test('all route and stop mutations require authentication and admin role',async()=>{
  for (const [method,path,body] of [['post','/api/routes',{name:'Test Route'}],['patch','/api/routes/unknown',{name:'Rename'}],['delete','/api/routes/unknown',{}],['put','/api/routes/unknown/stops',{stops:[]}],['post','/api/stops',{name:'Gate',lat:30,lng:31}],['patch','/api/stops/unknown',{name:'Gate'}],['delete','/api/stops/unknown',{}]]) {
    await request(app)[method](path).send(body).expect(401);
    await auth(request(app)[method](path),false).send(body).expect(403);
  }
});
test('admin route and stop management lists require an admin',async()=>{
  for (const path of ['/api/admin/routes','/api/admin/stops']) {
    await request(app).get(path).expect(401);
    await auth(request(app).get(path),false).expect(403);
  }
});
test('admin management lists include inactive routes and stops',async()=>{
  save(T.routes,{routeId:'old-route',name:'Old Loop',status:'inactive'});
  save(T.stops,{stopId:'old-stop',name:'Old Gate',lat:30,lng:31,status:'inactive'});
  const routes=(await auth(request(app).get('/api/admin/routes')).expect(200)).body;
  const stops=(await auth(request(app).get('/api/admin/stops')).expect(200)).body;
  assert.equal(routes[0].routeId,'old-route');assert.equal(routes[0].status,'inactive');assert.deepEqual(routes[0].stops,[]);
  assert.equal(stops[0].stopId,'old-stop');assert.equal(stops[0].status,'inactive');
});
test('timetables and next departures require a logged-in user',async()=>{
  await request(app).get('/api/timetables?routeId=RT-1').expect(401);
  await request(app).get('/api/departures/next?stopId=ST-1').expect(401);
  await auth(request(app).get('/api/timetables?routeId=RT-1'),false).expect(404);
  await auth(request(app).get('/api/departures/next?stopId=ST-1'),false).expect(404);
});
test('route lifecycle, case insensitive uniqueness, sanitization, search and soft delete',async()=>{
  const created=await auth(request(app).post('/api/routes')).send({name:'<b>Campus Loop</b>',description:'Main campus'}).expect(201);
  const id=created.body.routeId;assert.equal(created.body.name,'Campus Loop');
  await auth(request(app).post('/api/routes')).send({name:'campus loop'}).expect(409);
  const search=await request(app).get('/api/routes?q=CAMPUS').expect(200);assert.equal(search.body.length,1);
  await request(app).get('/api/routes/'+id).expect(200);
  await auth(request(app).patch('/api/routes/'+id)).send({name:'North Loop'}).expect(200);
  await auth(request(app).patch('/api/routes/'+id)).send({role:'admin'}).expect(400);
  await auth(request(app).delete('/api/routes/'+id)).expect(204);
  assert.deepEqual((await request(app).get('/api/routes')).body,[]);
  await request(app).get('/api/routes/'+id).expect(404);
  assert.equal(table(T.auditLog).size,3);
});
test('legacy routes without version, nameLower or stops can be reactivated safely',async()=>{
  save(T.routes,{routeId:'legacy-route',name:'Legacy Loop',status:'inactive'});
  const changed=await auth(request(app).patch('/api/routes/legacy-route')).send({status:'active'}).expect(200);
  assert.equal(changed.body.routeId,'legacy-route');
  assert.equal(changed.body.status,'active');
  assert.equal(changed.body.nameLower,'legacy loop');
  assert.deepEqual(changed.body.stops,[]);
  assert.equal((await request(app).get('/api/routes')).body[0].routeId,'legacy-route');
  assert.equal((await request(app).get('/api/routes/legacy-route').expect(200)).body.stops.length,0);
});
test('legacy route that already owns its name lock can be reactivated, but another route cannot take the name',async()=>{
  const { createHash } = require('crypto');
  const lock = n => 'name#' + createHash('sha256').update(n).digest('hex');
  save(T.routes,{routeId:'RT-9',name:'Old Loop',status:'inactive',stops:[{stopId:'',order:1}]});
  save(T.routes,{routeId:lock('old loop'),owner:'RT-9'});
  const r=await auth(request(app).patch('/api/routes/RT-9')).send({status:'active'}).expect(200);
  assert.equal(r.body.status,'active');assert.deepEqual(r.body.stops,[]);
  await request(app).get('/api/routes/RT-9').expect(200);
  await auth(request(app).post('/api/routes')).send({name:'old loop'}).expect(409);
});
test('stops CRUD, ordered route details and inactive stop filtering',async()=>{
  const a=(await auth(request(app).post('/api/stops')).send({name:'Gate A',lat:30,lng:31}).expect(201)).body;
  const b=(await auth(request(app).post('/api/stops')).send({name:'Library',lat:30.1,lng:31.1}).expect(201)).body;
  const r=(await auth(request(app).post('/api/routes')).send({name:'Library Loop'}).expect(201)).body;
  await auth(request(app).put('/api/routes/'+r.routeId+'/stops')).send({stops:[{stopId:a.stopId,order:2},{stopId:b.stopId,order:1}]}).expect(200);
  const detail=(await request(app).get('/api/routes/'+r.routeId).expect(200)).body;assert.deepEqual(detail.stops.map(s=>s.name),['Library','Gate A']);
  await auth(request(app).patch('/api/stops/'+a.stopId)).send({name:'Main Gate'}).expect(200);
  assert.equal((await request(app).get('/api/stops?q=MAIN')).body.length,1);
  await auth(request(app).delete('/api/stops/'+b.stopId)).expect(204);
  assert.equal((await request(app).get('/api/routes/'+r.routeId)).body.stops.length,1);
  await auth(request(app).put('/api/routes/'+r.routeId+'/stops')).send({stops:[{stopId:b.stopId,order:1}]}).expect(400);
});
test('invalid values, unknown IDs, injection and duplicate stop orders',async()=>{
  await auth(request(app).post('/api/stops')).send({name:'Gate',lat:500,lng:31}).expect(400);
  await auth(request(app).post('/api/stops')).send({name:'Gate',lat:'30',lng:31}).expect(400);
  await request(app).get('/api/routes/unknown').expect(404);
  await auth(request(app).patch('/api/routes/unknown')).send({name:'Valid Name'}).expect(404);
  await auth(request(app).patch('/api/stops/unknown')).send({name:'Gate'}).expect(404);
  await request(app).get('/api/routes/%ZZ').expect(400);
  await request(app).get('/api/routes/%7B%22%24ne%22%3Anull%7D').expect(400);
  await request(app).get('/api/routes?q='+encodeURIComponent("' OR 1=1 --")).expect(200,[]);
  await request(app).get('/api/routes?q='+ 'x'.repeat(51)).expect(400);
  await request(app).get('/api/routes?q[x]=bad').expect(200); // Express simple parser treats this as a different query key.
  await request(app).get('/api/routes?q=a&q=b').expect(400);
  for (const stops of [[],[null],[{stopId:'a',order:0}],[{stopId:'a',order:1},{stopId:'b',order:1}],[{stopId:'a',order:1},{stopId:'a',order:2}]])
    await auth(request(app).put('/api/routes/unknown/stops')).send({stops}).expect(400);
});
test('unexpected database failure is a generic 500 without details',async()=>{
  const send=db.send; db.send=async()=>{ throw new Error('private details'); };
  try { const r=await request(app).get('/api/routes').expect(500);assert.deepEqual(r.body,{error:{code:'INTERNAL_ERROR',message:'An unexpected error occurred.'}}); }
  finally { db.send=send; }
});
test('validation helpers reject impossible dates and times',()=>{
  const v=require('../middleware/validate');
  assert.equal(v.checkDate('2024-02-29'),null);assert.ok(v.checkDate('2025-02-29'));assert.ok(v.checkDate('2025-13-01'));
  assert.equal(v.checkTime('23:59'),null);assert.ok(v.checkTime('25:99'));assert.ok(v.checkNumber(NaN,'lat',-90,90));
});
test('search consumes all DynamoDB pages, including empty filtered pages',async()=>{
  const original=db.send;let calls=0;
  db.send=async command=>{
    if(command.constructor.name!=='ScanCommand')return original(command);
    calls++;if(calls===1)return{Items:[],LastEvaluatedKey:{routeId:'cursor'}};
    assert.deepEqual(command.input.ExclusiveStartKey,{routeId:'cursor'});
    return{Items:[{routeId:'r1',name:'Campus',nameLower:'campus',status:'active',stops:[]}]};
  };
  try {const r=await request(app).get('/api/routes?q=campus').expect(200);assert.equal(r.body.length,1);assert.equal(calls,2);}
  finally{db.send=original;}
});
test('route detail retries unprocessed BatchGet keys',async()=>{
  save(T.routes,{routeId:'r1',name:'Campus',status:'active',stops:[{stopId:'s1',order:1}]});
  save(T.stops,{stopId:'s1',name:'Gate',status:'active',lat:30,lng:31});
  const original=db.send;let calls=0;
  db.send=async command=>{if(command.constructor.name==='BatchGetCommand' && ++calls===1)return{UnprocessedKeys:command.input.RequestItems};return original(command);};
  try{const r=await request(app).get('/api/routes/r1').expect(200);assert.equal(r.body.stops[0].name,'Gate');assert.equal(calls,2);}
  finally{db.send=original;}
});
test('Lambda adapter rate limiter uses gateway source IP instead of forwarding header',async()=>{
  const {handler}=require('../lambda');
  const seen=[];const original=db.send;
  db.send=async command=>{if(command.constructor.name==='QueryCommand')seen.push(command.input.ExpressionAttributeValues[':s']);return original(command);};
  try{
    const result=await handler({version:'2.0',routeKey:'POST /api/auth/login',rawPath:'/api/auth/login',rawQueryString:'',headers:{'content-type':'application/json','x-forwarded-for':'198.51.100.99'},requestContext:{http:{method:'POST',path:'/api/auth/login',sourceIp:'192.0.2.10',protocol:'HTTP/1.1'},stage:'$default',requestId:'test'},body:JSON.stringify({email:'unknown@example.test',password:'Wrong12345'}),isBase64Encoded:false},{});
    assert.equal(result.statusCode,401);assert.ok(seen.includes('ip#192.0.2.10'));assert.ok(!seen.includes('ip#198.51.100.99'));
  }finally{db.send=original;}
});
test('known and unknown emails return the same credential error',async()=>{
  save(T.users,{email:'known@example.test',userId:'known',name:'Known',role:'student',passwordHash:await hashPassword('Correct12345')});
  const known=await request(app).post('/api/auth/login').send({email:'known@example.test',password:'Wrong12345'}).expect(401);
  const unknown=await request(app).post('/api/auth/login').send({email:'unknown@example.test',password:'Wrong12345'}).expect(401);
  assert.deepEqual(known.body,unknown.body);
});
test('a session cannot authenticate as a different database user',async()=>{
  table(T.sessions).get(key(T.sessions,{tokenHash:sha256(studentToken)})).email='admin@example.test';
  await auth(request(app).get('/api/auth/me'),false).expect(401);
});
test('concurrent same-name route creates cannot both succeed',async()=>{
  const responses=await Promise.all([
    auth(request(app).post('/api/routes')).send({name:'Concurrent Loop'}),
    auth(request(app).post('/api/routes')).send({name:'concurrent loop'})
  ]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);
  assert.equal((await request(app).get('/api/routes?q=concurrent')).body.length,1);
});
test('security logger excludes credentials, headers and arbitrary error details',()=>{
  const {log}=require('../middleware/logger');
  const lines=[];const original=console.log;console.log=line=>lines.push(line);
  try {log('warn','LOGIN_FAILED',{userId:'u1',password:'synthetic-password',token:'synthetic-token',headers:{authorization:'Bearer synthetic-token'},error:'private database details'});}
  finally {console.log=original;}
  const event=JSON.parse(lines[0]);assert.equal(event.event,'LOGIN_FAILED');assert.equal(event.userId,'u1');
  assert.deepEqual(Object.keys(event).sort(),['event','level','timestamp','userId']);
});
