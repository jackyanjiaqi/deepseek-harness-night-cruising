import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import test from 'node:test'
import {assets} from '../index.js'
import {guideType,guideText} from '../web/launch-guide.js'

test('every web module imported by the sign ticket page is served as a static asset',()=>{
  const webDir=fileURLToPath(new URL('../web/',import.meta.url))
  const expected=['/','/app.js','/tickets.js','/panel.js','/style.css','/ticket-status.js']
  for(const route of expected)assert.equal(assets.has(route),true,'missing static asset '+route)
  assert.deepEqual(assets.get('/ticket-status.js'),['ticket-status.js','text/javascript'])
  assert.deepEqual(assets.get('/launch-guide.js'),['launch-guide.js','text/javascript'])
  assert.deepEqual(assets.get('/launch-guide.css'),['launch-guide.css','text/css'])
  const modules=readdirSync(webDir).filter(name=>name.endsWith('.js'))
  for(const name of modules){
    const source=readFileSync(join(webDir,name),'utf8')
    for(const match of source.matchAll(/from '\.\/([^']+\.js)'/g)){
      assert.equal(assets.has('/'+match[1]),true,name+' imports unserved module '+match[1])
    }
  }
})

test('guide matches the selected file and keeps the path and npm task in the instructions',()=>{
  const choice={kind:'npm',path:'/my project/package.json',task:'dev:web'}
  assert.equal(guideType(choice),'npm')
  assert.match(guideText('npm',choice),/dev:web.* -- /)
  assert.equal(guideType({...choice,task:'serve:nc'}),'realtime')
  for(const [path,type] of [['client.js','script'],['play.py','python'],['start.sh','shell'],
    ['a game/start.zsh','shell'],['engine/nc-room.cjs','native']]){
    assert.equal(guideType({kind:'script',path}),type)
  }
  assert.equal(guideType({kind:'static',path:'index.html'}),'static')
  assert.doesNotMatch(guideText('script',{path:'client.js'}),/node server\.mjs/)
  for(const type of ['npm','unity','godot','unreal','realtime','flutter','bevy']){
    const text=guideText(type,choice)
    assert.ok(text.includes(choice.path))
    assert.ok(text.includes('\n\n')&&!text.includes('\\n\\n'))
  }
})

test('game page and resource hints do not embed example paths',()=>{
  const html=readFileSync(new URL('../web/tickets.html',import.meta.url),'utf8')
  for(const id of ['game-page','game-resources']){
    const field=html.match(new RegExp('<(?:input|textarea)[^>]*id="'+id+'"[^>]*>'))?.[0]
    const hint=field?.match(/placeholder="([^"]+)"/)?.[1]
    assert.ok(hint,id)
    assert.doesNotMatch(hint,/play\/|index\.html|star\.(?:js|css)/i)
  }
})
