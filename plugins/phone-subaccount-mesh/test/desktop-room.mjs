// Run after restoring the NC patch editor. Only synthetic data enters the disposable profile.
import {transformSync} from 'esbuild'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {ticketPanelPolicy} from '../index.js'
import {plan,launch} from '../src/game-source.js'
const require=createRequire(import.meta.url)
const source=fileURLToPath(new URL('../',import.meta.url))
const desktop=process.env.NC_DESKTOP_SOURCE||join(source,'../../.build/patch-work-0.3.0-rc.3/apps/desktop/src')
const root=mkdtempSync(join(tmpdir(),'nc-guest-'))
const write=(file,data)=>writeFileSync(join(root,file),data)
try{
  for(const name of ['browser-guests','ipc','preload-room','web-document']){
    const code=transformSync(readFileSync(join(desktop,name+'.ts'),'utf8'),{loader:'ts',format:name==='preload-room'?'cjs':'esm'}).code.replace('./ipc.ts','./ipc.mjs')
    write(name+(name==='preload-room'?'.cjs':'.mjs'),code)
  }
  const p=await plan({root:join(source,'examples/star'),path:'play/index.html',resources:['star.js','star.css']})
  const star=await launch(p.raw,p.revision)
  try{write('star.html',star.files.get('/'))}finally{await star.release()}
  write('owner.cjs',`const {contextBridge,ipcRenderer}=require('electron')
    contextBridge.exposeInMainWorld('ncRoomGuest',{
      acquire:(html,nonce)=>ipcRenderer.invoke('acquire',{kind:'nc-game',html,nonce}),
      release:lease=>ipcRenderer.invoke('release',lease)
    })`)
  write('main.mjs',`import {app,BrowserWindow,ipcMain,webContents,protocol} from 'electron'
    import {readFileSync} from 'node:fs'
    import {createServer} from 'node:http'
    import {randomUUID} from 'node:crypto'
    import {forwardWebRequest} from './web-document.mjs'
    import {DesktopBrowserGuests} from './browser-guests.mjs'
    import assert from 'node:assert/strict'
    import {setTimeout as wait} from 'node:timers/promises'
    protocol.registerSchemesAsPrivileged([{scheme:'dsh-app',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}])
    const base=${JSON.stringify(source)}
    const nonce=randomUUID()
    const server=createServer((req,res)=>{
      if(req.headers.cookie!=='synthetic=dsh'){res.statusCode=403;return res.end()}
      res.setHeader('Content-Type','text/html; charset=utf-8')
      if(req.url.startsWith('/preview?')&&req.method==='POST'){
        res.setHeader('content-security-policy',"script-src 'nonce-"+nonce+"'")
        return res.end(readFileSync('star.html','utf8').replaceAll('__NC_NONCE__',nonce))
      }
      if(req.url.endsWith('.js')||req.url.endsWith('.css')){
        res.setHeader('Content-Type',req.url.endsWith('.js')?'text/javascript':'text/css')
        if(req.url==='/tickets.js')return res.end(readFileSync('tickets.js'))
        return res.end(readFileSync(base+'web/'+req.url.slice(1)))
      }
      if(req.url==='/panel'){
        res.setHeader('Content-Security-Policy',${JSON.stringify(ticketPanelPolicy)})
        return res.end(readFileSync('panel.html'))
      }
      res.end('<style>*{margin:0}iframe{display:block;width:100%;height:100vh;border:none}</style><iframe src="/panel"></iframe>')
    })
    app.disableHardwareAcceleration()
    app.setPath('userData',process.cwd())
    app.on('web-contents-created',(_,wc)=>wc.on('console-message',d=>{if(d.level==='error')console.log('renderer',d.message?.slice(0,180))}))
    app.whenReady().then(async()=>{
    app.dock?.hide()
    try{
      await new Promise(done=>server.listen(0,'127.0.0.1',done))
      const origin='http://127.0.0.1:'+server.address().port
      const owner=new BrowserWindow({show:false,width:900,height:650,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:true,preload:process.cwd()+'/owner.cjs'}})
      const guests=new DesktopBrowserGuests(()=>origin)
      guests.bind(owner,()=>()=>{})
      ipcMain.handle('acquire',(e,data)=>{
        assert.equal(e.senderFrame,owner.webContents.mainFrame)
        return guests.acquire(e.sender,data)
      })
      ipcMain.handle('release',(e,key)=>guests.release(e.sender,key))
      protocol.handle('dsh-app',req=>forwardWebRequest(req,origin,'synthetic=dsh'))
      await owner.loadURL('dsh-app://app/')
      const run=(code,user=false)=>owner.webContents.mainFrame.frames[0].executeJavaScript(code,user)
      async function until(fn,label){
        for(let i=0;i<100;i++){if(await fn())return;await wait(75)}
        throw Error('Timed out: '+label)
      }
      await until(()=>run('window.preview?.getChatIntegration()?.mode==="builtin"'),'attach')
      const guest=webContents.getAllWebContents().find(x=>x.getType()==='webview')
      assert.ok(guest)
      assert.notEqual(guest.session,owner.webContents.session)
      assert.ok(guest.getURL().startsWith('https://nc-game.invalid/'))
      assert.equal(await guest.session.fetch(guest.getURL()).then(r=>r.ok,()=>false),false,'no second access to game URL')
      const inspect=code=>guest.executeJavaScript(code,true)
      assert.equal(await inspect('window.origin'),'null')
      assert.equal(await inspect('typeof require'), 'undefined')
      assert.equal(await inspect('window.open("about:blank")===null'),true)
      assert.equal(await inspect('typeof window.dshDesktop'),'undefined')
      assert.equal(await inspect('typeof window.ncRoomGuest'),'undefined')
      assert.equal(await inspect('typeof window.ncGame.chat.mount'),'function')
      assert.equal(await inspect('fetch("https://nc-game.invalid/leak").then(()=>true,()=>false)'),false)
      assert.equal(await inspect('document.querySelector("#score").textContent'),'已点亮 7 颗')
      await inspect('document.querySelector("#nc-room-chat").shadowRoot.querySelector("#ball").click()')
      const size=async()=>{
        const point=await inspect('(()=>{const r=document.querySelector("#nc-room-chat").shadowRoot.querySelector("#size").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()')
        for(const type of ['mouseDown','mouseUp'])guest.sendInputEvent({...point,type,button:'left',clickCount:1})
      }
      assert.equal(await inspect('ncGame.fullscreen.enter().catch(e=>e.message)'),'gesture-required')
      await size()
      await until(()=>inspect('window.ncGame.fullscreen.active'),'activate')
      for(const [w,h] of [[900,650],[560,410],[1024,640]]){
        owner.setContentSize(w,h)
        await until(async()=>await inspect('innerWidth')===w&&await inspect('innerHeight')===h,'guest layout '+w)
        assert.equal(await run('document.documentElement.scrollHeight===innerHeight'),true)
      }
      await size()
      await until(async()=>!await inspect('window.ncGame.fullscreen.active'),'exit')
      assert.equal(await run('document.getElementById("live-frame").tagName'),'WEBVIEW')
      assert.equal(await inspect('document.querySelector("#score").textContent'),'已点亮 7 颗')
      assert.equal(await inspect('window.opener'),null)
      assert.equal(await inspect('(()=>{try{return document.cookie}catch{return ""}})()'),'')
      await size()
      await until(()=>inspect('ncGame.fullscreen.active'),'enter before revocation')
      await run('window.revoke=true')
      await until(()=>guest.isDestroyed(),'release on owner access denial')
      assert.equal(await run('document.querySelector("#live-frame")===null&&!document.documentElement.classList.contains("room-full")'),true)
      console.log('PASS isolated Electron guest, DSH forwarding, no cookies, denied fetch and popup, one-use URL, resize and revocation')
      server.close();app.exit(0)
    }catch(e){console.error(e);app.exit(1)}
    })`)
  write('panel.html',readFileSync(join(source,'web/tickets.html'),'utf8'))
  write('tickets.js',`
    import {roomPanel} from './room-panel.js'
    document.body.replaceChildren(...['room-stage','room-archive','chat-test-dialog','chat-mode','chat-test','room-chats','live-members','archive-events','show-history','result'].map(id=>document.getElementById(id)).filter(Boolean))
    const state={epoch:'1',game:{protocol:'nc-web/v1'},table:{game:{stars:7},version:2}}
    window.preview=roomPanel(async()=>{
      if(window.revoke)throw Object.assign(Error('owner-required'),{status:403})
      return {table:state.table,events:[],through:0}
    },()=>({epoch:'1',account:'owner'}),()=>state)
    window.preview.update()
  `)
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE
  const result=spawnSync(require('electron'),['main.mjs'],{env,cwd:root,stdio:'inherit',timeout:35000})
  if(result.status!==0)throw result.error||Error('Electron test failed: '+result.status)
}finally{rmSync(root,{recursive:true,force:true})}
