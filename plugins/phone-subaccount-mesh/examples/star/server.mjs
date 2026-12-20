import http from 'node:http'
import https from 'node:https'
import {readFileSync} from 'node:fs'
import {parseArgs} from 'node:util'
const {values}=parseArgs({options:Object.fromEntries(['host','port','cert','key','config'].map(k=>[k,{type:'string'}]))})
const config=values.config?JSON.parse(readFileSync(values.config)):{}
const host=values.host||process.env.HOST||config.host||'127.0.0.1'
const port=Number(values.port||process.env.PORT||config.port||8101)
if(host!=='127.0.0.1'||!port)throw Error('expected a loopback address and a port')
const cert=values.cert||process.env.TLS_CERT||config.cert,key=values.key||process.env.TLS_KEY||config.key
const init=readFileSync(0,'utf8').trim()
const token=init&&JSON.parse(init).token
const files=new Map(['play/index.html','play/star.js','play/star.css'].map(path=>['/'+path,readFileSync(new URL('./'+path,import.meta.url))]))
async function serve(req,res){
  res.setHeader('cache-control','no-store')
  if(token&&req.headers.authorization!=='Bearer '+token){res.writeHead(403);res.end();return}
  if(req.url==='/ready')return res.end(JSON.stringify({protocol:'nc-web/v1',ready:true}))
  if(req.url==='/action'&&req.method==='POST'){
    let data=''
    for await(const chunk of req)data+=chunk
    try{
      const {input,game}=JSON.parse(data)
      if(input==='light')return res.end(JSON.stringify({game:{stars:(game.stars||0)+1}}))
    }catch{}
    res.writeHead(400);res.end();return
  }
  const path=req.url==='/'?'/play/index.html':req.url
  if(!files.has(path)){res.writeHead(404);res.end();return}
  res.setHeader('Content-Type',path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'text/html; charset=utf-8')
  res.end(files.get(path))
}
const server=cert?https.createServer({cert:readFileSync(cert),key:readFileSync(key)},serve):http.createServer(serve)
server.listen(port,host,()=>console.log('星图已在回环端口 '+port+' 就绪'))
