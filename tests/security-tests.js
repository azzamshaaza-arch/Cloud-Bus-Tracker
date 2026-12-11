// Run against your own Floci API only. Creates disposable test users and soft-deletes test resources.
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const base = process.env.API_URL;
if (!base) throw new Error('Set API_URL or use tests/security-tests.sh.');
const url = new URL(base);
if (!(url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname.endsWith('.localhost.floci.io'))) throw new Error('This suite is restricted to local Floci.');
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'cbt-security-'));
let failures=0, skipped=0, codes=[];
const suffix=randomUUID().slice(0,8), password='Test-'+randomUUID();
let student, other, admin=process.env.ADMIN_TOKEN;
// EC2 version: the load balancer (e.g. http://localhost:8088) fronts nginx + Express, not API Gateway.
const viaGateway = url.hostname.endsWith('.localhost.floci.io');
// Reads ADMIN_EMAIL / ADMIN_PASSWORD from the git-ignored backend/.env without printing them.
function localEnv(name) {
  if (process.env[name]) return process.env[name];
  try { const line=fs.readFileSync(path.join(__dirname,'..','backend','.env'),'utf8').split(/\r?\n/).find(l=>l.startsWith(name+'=')); return line ? line.slice(name.length+1).trim().replace(/^['"]|['"]$/g,'') : ''; } catch { return ''; }
}
function http(method, route, body, token, headers=[]) {
  const args=['--silent','--show-error','--max-time','20','-X',method,'-D',path.join(temp,'headers'),'-o',path.join(temp,'body'),'-w','%{http_code}',base+route];
  if (token) args.push('-H','Authorization: Bearer '+token);
  if (body !== undefined) args.push('-H','Content-Type: application/json','--data-binary',JSON.stringify(body));
  headers.forEach(h=>args.push('-H',h));
  let status;
  try { status=Number(execFileSync('curl',args,{encoding:'utf8'})); }
  catch {
    // execFileSync errors include the command arguments, including bearer tokens.
    throw new Error('HTTP request could not complete. Check the local API and connectivity.');
  }
  const raw=fs.readFileSync(path.join(temp,'body'),'utf8'); let data;try {data=JSON.parse(raw);}catch {data=null;}
  return {status,data,raw,headers:fs.readFileSync(path.join(temp,'headers'),'utf8')};
}
function expect(r,code) { codes.push(r.status); if (r.status !== code) throw new Error('expected HTTP '+code+', got '+r.status); return r; }
function check(condition,message) { if (!condition) throw new Error(message); }
function skip(reason) { const e=new Error(reason);e.skip=true;throw e; }
function needsAdmin() { if (!admin) skip('Set ADMIN_TOKEN for admin fixtures.'); }
async function run(id,label,fn) {
  codes=[];
  try { await fn();console.log(id+' PASS '+label+' HTTP ['+codes.join(', ')+']'); }
  catch(e) { if(e.skip) {skipped++;console.log(id+' SKIP '+label+' HTTP ['+codes.join(', ')+']: '+e.message);} else {failures++;console.log(id+' FAIL '+label+': '+e.message);} }
}
function account(tag) {
  const email=tag+'-'+suffix+'@example.test';
  expect(http('POST','/api/auth/register',{name:'Security Test',email,password,role:'admin'}),201);
  return expect(http('POST','/api/auth/login',{email,password}),200).data.token;
}
(async()=>{
  try {
    expect(http('GET','/api/health'),200);student=account('a');other=account('b');
    if (!admin && localEnv('ADMIN_EMAIL') && localEnv('ADMIN_PASSWORD')) {
      const r=http('POST','/api/auth/login',{email:localEnv('ADMIN_EMAIL'),password:localEnv('ADMIN_PASSWORD')});
      if (r.status===200 && r.data?.token) admin=r.data.token; else console.log('NOTE admin login failed (HTTP '+r.status+'); admin-only checks will SKIP.');
    }
    if (!process.env.TEST_STOP_ID) { const s=http('GET','/api/stops'); const first=Array.isArray(s.data)?s.data.find(x=>!x.status||x.status==='active'):null; if (first) process.env.TEST_STOP_ID=first.stopId; }
    if (!process.env.INVALID_TIMETABLE_JSON) process.env.INVALID_TIMETABLE_JSON=JSON.stringify({routeId:'not a valid id!',name:''});
    await run(1,'Unauthenticated favorites',()=>expect(http('GET','/api/favorites'),401));
    await run(2,'Student cannot create routes',()=>expect(http('POST','/api/routes',{name:'Forbidden '+suffix},student),403));
    await run(3,'Student cannot publish announcements',()=>expect(http('POST','/api/announcements',{},student),403));
    await run(4,'Favorite ownership',()=>{
      const stopId=process.env.TEST_STOP_ID;if (!stopId) skip('Set TEST_STOP_ID to an active disposable stop.');
      expect(http('POST','/api/favorites',{stopId},student),201);
      try {
        const listOf=d=>Array.isArray(d)?d:d?.favorites;
        const list=listOf(expect(http('GET','/api/favorites',undefined,other),200).data);
        check(Array.isArray(list) && !list.some(x=>x.stopId===stopId),'Other student sees the favorite or response contract differs.');
        expect(http('DELETE','/api/favorites/'+stopId,undefined,other),404);
        const own=listOf(expect(http('GET','/api/favorites',undefined,student),200).data)||[];
        check(own.some(x=>x.stopId===stopId),'Owner favorite changed.');
      } finally {http('DELETE','/api/favorites/'+stopId,undefined,student);}
    });
    await run(5,'Invalid input, size and media type',()=>{
      expect(http('POST','/api/auth/register',{}),400);
      expect(http('POST','/api/auth/register',{name:'x'.repeat(20000)}),413);
      expect(http('POST','/api/auth/register',undefined,undefined,['Content-Type: text/plain']),415);
      expect(http('GET','/api/routes/%7B%22%24ne%22%3Anull%7D'),400);
      needsAdmin();expect(http('POST','/api/stops',{name:'Bad latitude',lat:500,lng:31},admin),400);
      if (!process.env.INVALID_TIMETABLE_JSON) skip('S1 checks completed; set INVALID_TIMETABLE_JSON for Aya’s invalid-time case.');
      expect(http('POST','/api/timetables',JSON.parse(process.env.INVALID_TIMETABLE_JSON),admin),400);
    });
    await run(6,'Injection',()=>{
      const r=expect(http('GET','/api/routes?q='+encodeURIComponent("' OR 1=1 --")),200);check(Array.isArray(r.data)&&r.data.length===0,'Expected empty search.');
      expect(http('GET','/api/routes?q='+ 'x'.repeat(51)),400);
    });
    await run(7,'Stored XSS in route names',()=>{
      needsAdmin();const r=expect(http('POST','/api/routes',{name:'<script>alert(1)</script>Route '+suffix},admin),201);
      try {check(!/[<>]/.test(r.data.name),'Tags were retained.');}finally{http('DELETE','/api/routes/'+r.data.routeId,undefined,admin);}
      skip('S1 sanitization checked; capture browser CSP evidence and Aya’s announcement test.');
    });
    // Run brute force last so this IP can finish all other authentication checks.
    await run(9,viaGateway?'Gateway allow-list':'Unknown routes and methods refused',()=>{
      for (const [method,p] of [['DELETE','/api/users'],['GET','/admin'],['TRACE','/api/routes']]) {
        if (viaGateway) { const r=expect(http(method,p),404);check(r.data?.message==='Not Found','Expected API Gateway 404, not Express fallback.'); }
        else { const r=http(method,p); codes.push(r.status); check(r.status===404||r.status===405,'expected HTTP 404 or 405, got '+r.status); }
      }
      if (viaGateway) skip('HTTP checks completed; verify no matching Lambda invocation in CloudWatch.');
    });
    await run(10,'Logout and expiry',()=>{
      const token=account('logout');expect(http('POST','/api/auth/logout',{},token),204);expect(http('GET','/api/auth/me',undefined,token),401);
      if (!process.env.EXPIRED_TOKEN) skip('Logout passed; supply EXPIRED_TOKEN from an expired test session.');
      expect(http('GET','/api/auth/me',undefined,process.env.EXPIRED_TOKEN),401);
    });
    await run(11,'CORS denies foreign origin',()=>{
      const r=http('OPTIONS','/api/routes',undefined,undefined,['Origin: http://evil.example','Access-Control-Request-Method: POST']);
      check(!/^access-control-allow-origin:/im.test(r.headers),'Foreign origin allowed.');
    });
    await run(12,'Secret exposure',()=>{
      const py=['python3','python','py'].find(c=>{try{execFileSync(c,['--version'],{stdio:'ignore'});return true;}catch{return false;}});
      // Same checks as tests/secret-review.py, in Node when Python is not installed. Prints locations only.
      const out=py?execFileSync(py,['tests/secret-review.py'],{encoding:'utf8'}):(()=>{
        const pats=[/AKIA[0-9A-Z]{16}/,/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,/gh[pousr]_[A-Za-z0-9]{30,}/,/aws_secret_access_key[ \t]*[=:][ \t]*['"]?[A-Za-z0-9\/+=]{40}/i];
        const files=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
        const issues=[];
        for (const f of files) {
          const name=path.basename(f); if (!fs.existsSync(f)||!fs.statSync(f).isFile()) continue;
          if (name==='.env'||(name.startsWith('.env.')&&name!=='.env.example')) issues.push(f+' (environment file)');
          if (!/\.(png|jpg|zip)$/i.test(f)&&pats.some(r=>r.test(fs.readFileSync(f,'latin1')))) issues.push(f+' (possible credential)');
        }
        const history=execFileSync('git',['log','-p','--all','--format=commit %h'],{encoding:'latin1',maxBuffer:1<<28});
        if (pats.some(r=>r.test(history))) issues.push('git history (possible credential; review privately)');
        return issues.map(i=>'REVIEW '+i+'\n').join('')+(issues.length?'':'Heuristic secret scan (Node): PASS. Files and full git history checked.\n');
      })();
      process.stdout.write(out);
      check(!/^REVIEW /m.test(out),'Secret review flagged files (see REVIEW lines).');skip('Local review passed; inspect GitHub alerts, personal repo and deployed bucket.');});
    await run(13,'Sensitive log review',()=>{
      if (viaGateway) skip('Review CloudWatch for password, Bearer and token values; record redacted evidence.');
      // Searches the EC2 log group for this run's test password and for bearer tokens. Prints counts only.
      const find=pattern=>{ try { return Number(execFileSync('aws',['logs','filter-log-events','--log-group-name','/cbt/ec2','--filter-pattern',pattern,'--query','length(events)','--output','text'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim())||0; } catch { return -1; } };
      const pw=find('"'+password+'"'), bearer=find('"Bearer "'), total=find('REQUEST');
      if (pw<0||bearer<0||total<0) skip('AWS CLI not available; review /cbt/ec2 manually.');
      check(total>0,'No REQUEST lines in /cbt/ec2, so there was nothing to review.');
      check(pw===0,'The test password appears in the logs.');check(bearer===0,'A bearer token appears in the logs.');
      console.log('   reviewed '+total+' REQUEST log lines: 0 passwords, 0 bearer tokens');
    });
    await run(14,'Registration cannot assign admin',()=>{check(expect(http('GET','/api/auth/me',undefined,student),200).data.role==='student','Role escalation.');});
    await run(15,'IAM review',()=>{
      const policy=JSON.parse(fs.readFileSync('infra/iam/cbt-api-policy.json','utf8'));
      check(policy.Statement.every(s=>![s.Resource].flat().includes('*')),'Wildcard resource.');
      check(policy.Statement.filter(s=>JSON.stringify(s.Resource).includes('CbtAuditLog')).every(s=>![s.Action].flat().some(a=>a.includes('Delete')||a==='dynamodb:*')),'Audit deletion allowed.');
      skip('Local policy checks passed; compare deployed policy and record Floci non-enforcement.');
    });
    await run(16,'API and page security headers',()=>{
      const r=expect(http('GET','/api/routes'),200);
      for(const value of [/x-content-type-options:\s*nosniff/i,/x-frame-options:\s*DENY/i,/content-security-policy:/i])check(value.test(r.headers),'Missing security header.');
      check(!/x-powered-by:/i.test(r.headers),'X-Powered-By exposed.');
      for(const name of ['index','route','login','register','admin'])check(fs.readFileSync('frontend/'+name+'.html','utf8').includes("script-src 'self'"),'Missing page CSP.');
    });
    await run(8,'Brute force limit',()=>{
      for(let i=0;i<8;i++)expect(http('POST','/api/auth/login',{email:'absent-'+suffix+'@example.test',password:'WrongPassword123'}),i<5?401:429);
      skip('HTTP rate-limit passed; capture LOGIN_FAILED events and monitor evidence.');
    });
  } finally {
    for(const token of [student,other].filter(Boolean))try{http('POST','/api/auth/logout',{},token);}catch{}
    fs.rmSync(temp,{recursive:true,force:true});
  }
  console.log('Summary: '+failures+' failed; '+skipped+' incomplete/manual. HTTP expectations appear beside failures.');
  process.exitCode=failures?1:skipped?2:0;
})().catch(()=>{fs.rmSync(temp,{recursive:true,force:true});console.error('Suite setup failed. Check Floci, tables and API_URL; wait 15 minutes after a previous rate-limit run.');process.exitCode=1;});
