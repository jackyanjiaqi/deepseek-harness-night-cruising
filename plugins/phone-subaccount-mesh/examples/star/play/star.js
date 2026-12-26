window.ncGame?.chat?.mount({presentation:'bubble'})
const render=n=>{
  document.querySelector('#sky').textContent='✦ '.repeat(n%12)+'✧ '.repeat(12-n%12)
  document.querySelector('#score').textContent='已点亮 '+n+' 颗'
}
let points=0
render(0)
addEventListener('nc-state',e=>render(e.detail.game.stars??e.detail.game.count??0))
document.querySelector('#light').onclick=()=>window.ncGame?window.ncGame.play('light'):render(++points)
