import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import test from 'node:test'
import {assets} from '../index.js'

test('every web module imported by the sign ticket page is served as a static asset',()=>{
  const webDir=fileURLToPath(new URL('../web/',import.meta.url))
  const expected=['/','/app.js','/tickets.js','/panel.js','/style.css','/ticket-status.js']
  for(const route of expected)assert.equal(assets.has(route),true,'missing static asset '+route)
  assert.deepEqual(assets.get('/ticket-status.js'),['ticket-status.js','text/javascript'])
  const modules=readdirSync(webDir).filter(name=>name.endsWith('.js'))
  for(const name of modules){
    const source=readFileSync(join(webDir,name),'utf8')
    for(const match of source.matchAll(/from '\.\/([^']+\.js)'/g)){
      assert.equal(assets.has('/'+match[1]),true,name+' imports unserved module '+match[1])
    }
  }
})
