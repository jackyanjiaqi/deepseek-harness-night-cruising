'use strict'
// DSH file-row entry. Launch the reviewed local authority over anonymous pipes.
const fs=require('node:fs')
const path=require('node:path')
const {engine}=require('./vendor/engine.cjs')
const {serve,protocol}=require('./vendor/host.cjs')
const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'nc-room.json'),'utf8'))
const {executable,args=[],capacity,stepHz}=manifest.engine
const target=path.resolve(__dirname,executable)
if(manifest.protocol!==protocol||!target.startsWith(__dirname+path.sep)||
   fs.realpathSync(target)!==target||!fs.statSync(target).isFile()||
   !Array.isArray(args)||args.some(x=>typeof x!=='string'||x.includes('\0')))
  throw Error('Invalid engine entry')
serve(engine({executable:target,args,capacity,stepHz,cwd:__dirname}),__dirname,manifest)
  .catch(error=>{console.error(error.message);process.exitCode=1})
