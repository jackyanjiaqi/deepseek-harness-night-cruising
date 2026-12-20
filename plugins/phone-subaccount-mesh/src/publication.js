// Optional coordination among independently installed DSH plugins in this Host.
// No cross-process discovery, credentials or ability to stop another owner's server.
import {realpathSync} from 'node:fs'
import {relative,isAbsolute,sep} from 'node:path'
import process from 'node:process'
const slots=process[Symbol.for('dsh.nc.local-publications.v1')]??=new Set()
function inside(a,b){
  const path=relative(a,b)
  return !isAbsolute(path)&&path!=='..'&&!path.startsWith('..'+sep)
}
export function reserve(root,kind){
  root=realpathSync(root)
  for(const entry of slots){
    if(entry.kind!==kind&&(inside(entry.root,root)||inside(root,entry.root))){
      throw Object.assign(Error(kind==='room'?'请先停止与游戏目录重叠的脚本或文档服务。':'目录正在发布持票游戏，不能同时开普通预览。'),
        {code:'preview-conflict',status:409})
    }
  }
  const entry={root,kind}
  slots.add(entry)
  return ()=>slots.delete(entry)
}
