#!/usr/bin/env node
'use strict';
// Read public source pages with the ordinary browser when their HTTP endpoint
// serves an error to the command-line client. Cached HTML is shared with Python.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../..');
function accessVerification(html){
  const body=(html.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i)||[])[1];
  if(body===undefined)return false;
  const visible=body.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'').replace(/<[^>]*>|&nbsp;|&#160;/gi,' ').replace(/\s+/g,' ').trim();
  return (/<title\b[^>]*>\s*(?:One moment, please\.{3}|请稍候(?:\.{3}|…))\s*<\/title\s*>/i.test(html)&&/^(?:Loader\s*)?(?:Please wait while your request is being verified(?:\.{3}|…)?|正在验证您的请求，请稍候(?:\.{3}|…))$/i.test(visible))||(/_incapsula_resource/i.test(html)&&!visible);
}
async function main(){
  const requests=JSON.parse(fs.readFileSync(0,'utf8'));
  const server=await chromium.launchServer({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:fs.existsSync(chromium.executablePath())?{}:{channel:'chrome'})});
  const browser=await chromium.connect(server.wsEndpoint());
  const directory=path.join(ROOT,'data','horses_cache');fs.mkdirSync(directory,{recursive:true});
  const context=await browser.newContext();let next=0,done=0,failed=0;
  async function worker(){
    const page=await context.newPage();
    await page.route('**/*',route=>['image','media','font'].includes(route.request().resourceType())?route.abort():route.continue());
    while(next<requests.length){
      const url=requests[next++];
      const file=path.join(directory,crypto.createHash('sha1').update(url).digest('hex').slice(0,16)+'.txt');
      if(fs.existsSync(file)&&Date.now()-fs.statSync(file).mtimeMs<86400000&&!accessVerification(fs.readFileSync(file,'utf8'))){done++;continue;}
      try{
        const response=await page.goto(url,{waitUntil:'commit',timeout:25000});
        if(response.status()!==200)throw new Error('HTTP '+response.status());
        const html=await response.text();
        if(accessVerification(html))throw new Error('Source access verification');
        if(/<title>[^<]*(?:パラメータエラー|404 Not Found|403 Forbidden)/i.test(html)||/class="cover_error"/.test(html))throw new Error('Source error page');
        const temporary=file+'.browser-'+process.pid+'.tmp';fs.writeFileSync(temporary,html);fs.renameSync(temporary,file);
      }catch(error){failed++;if(failed<=3)process.stderr.write(JSON.stringify({url,error:error.message.slice(0,160)})+'\n');}
      done++;if(done%20===0||done===requests.length)process.stdout.write('browser source '+done+'/'+requests.length+'\n');
    }
    await Promise.race([page.close().catch(()=>{}),new Promise(resolve=>setTimeout(resolve,2000))]);
  }
  try{await Promise.all([worker(),worker(),worker()]);process.stdout.write('browser sources saved '+(done-failed)+'; unavailable '+failed+'\n');}
  finally{
    await Promise.race([browser.close().catch(()=>{}),new Promise(resolve=>setTimeout(resolve,3000))]);
    await server.kill();
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
