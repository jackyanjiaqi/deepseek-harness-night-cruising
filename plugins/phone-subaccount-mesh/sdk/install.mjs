// Copy only the public game adapter. The DSH bridge stays in the plugin.
import {readFile,writeFile,mkdir,realpath} from 'node:fs/promises'
import {join,resolve} from 'node:path'
const [root,...flags]=process.argv.slice(2)
if(!root||flags.some(x=>x!=='--engine'))throw Error('node install.mjs <game-root> [--engine]')
const dest=join(await realpath(resolve(root)),'vendor')
await mkdir(dest,{recursive:true})
if(await realpath(dest)!==dest)throw Error('Refusing symlink in output path')
const add=[]
for(const name of ['host.cjs','player.js',...(flags.includes('--engine')?['engine.cjs','nc-room.cjs']:[])]){
  const contents=await readFile(new URL(name,import.meta.url))
  const target=join(name==='nc-room.cjs'?resolve(dest,'..'):dest,name)
  try{
    if(await realpath(target)!==target||!contents.equals(await readFile(target)))throw Error('Preserving existing '+target+' — review it before upgrading')
  }catch(error){
    if(error.code!=='ENOENT')throw error
    add.push({target,contents})
  }
}
for(const {target,contents} of add)await writeFile(target,contents,{flag:'wx'})
console.log('SDK ready in',dest)
