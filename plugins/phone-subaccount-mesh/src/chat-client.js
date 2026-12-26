// Serialized into the opaque game document. The MessagePort never carries account credentials.
export function createChat(send,subscribe,nonce,consumeClick){
  let mode='none',phase='connecting',cursor='0',unread=0,open=false,component,users=[]
  const events=[],followers=new Set(),pending=new Map()
  const modes=new Set()
  let full=false,transition
  const changes=new Set()
  function resize(active){
    if(transition)return Promise.reject(Error('fullscreen-busy'))
    if(full===active)return Promise.resolve(full)
    if(consumeClick&&!consumeClick())return Promise.reject(Error('gesture-required'))
    return new Promise((resolve,reject)=>{
      const id=crypto.randomUUID()
      transition={id,resolve,reject}
      send({fullscreen:{id,active}})
    })
  }
  const fullscreen=Object.freeze({
    get active(){return full},
    enter:()=>resize(true),exit:()=>resize(false),toggle:()=>resize(!full),
    onChange(fn){changes.add(fn);fn(full);return ()=>changes.delete(fn)}
  })
  const integration=next=>{
    if(mode===next)return
    mode=next;send({chatMode:mode})
    for(const notify of modes)notify(mode)
  }
  const fail=(id,code)=>{
    const entry=pending.get(id)
    if(!entry)return
    clearTimeout(entry.timer);pending.delete(id)
    entry.reject(Object.assign(new Error(code),{code}))
  }
  function notify(){
    for(const f of followers)f.status({phase,unread,members:users,cursor})
  }
  subscribe(m=>{
    if(m.t==='fullscreen'){
      if(m.id&&m.id!==transition?.id)return
      full=m.active===true
      if(transition&&(!m.id||m.id===transition.id)){
        if(m.error)transition.reject(Error(m.error))
        else transition.resolve(full)
        transition=null
      }
      for(const fn of changes)fn(full)
    }
    if(m.t==='status'){
      if(['connected','playing','retry-ready'].includes(m.phase))phase='connected'
      else phase=m.phase
      if(phase!=='connected')for(const id of pending.keys())fail(id,'delivery-unknown')
      notify()
    }
    if(m.t==='roster'){users=m.players;notify()}
    if(m.t==='chat-gap'){
      phase='gap'
      for(const id of pending.keys())fail(id,'delivery-unknown')
      notify()
    }
    if(m.t==='chat-error')fail(m.id,m.code)
    if(m.t==='chat-receipt'){
      const id=m.receipt.clientMessageId,entry=pending.get(id)
      if(entry){clearTimeout(entry.timer);pending.delete(id);entry.resolve(m.receipt)}
    }
    if(m.t==='chat-events'){
      if(phase==='gap')phase='connected'
      for(const e of m.events){
        if(BigInt(e.seq)<=BigInt(cursor))continue
        cursor=e.seq
        events.push(Object.freeze(e))
        if(events.length>500)events.shift()
        if(!open)unread++
        for(const f of followers)f.event(e)
      }
      if(m.through&&BigInt(m.through)>BigInt(cursor))cursor=m.through
      notify()
    }
  })
  function bind(after,event,status=()=>{}){
    const f={event,status}
    followers.add(f)
    for(const e of events)if(BigInt(e.seq)>BigInt(after))event(e)
    notify()
    return ()=>followers.delete(f)
  }
  const api={
    fullscreen,
    getChatIntegration:()=>mode,
    onChatIntegrationChanged(fn){modes.add(fn);return ()=>modes.delete(fn)},
    snapshot:()=>({phase,events:[...events],members:users,cursor,unread}),
    follow({after='0'},fn,status){
      if(typeof fn!=='function')throw Error('chat callback required')
      const stop=bind(after,fn,status)
      if(mode==='none')integration('custom')
      return stop
    },
    markRead({through}){
      unread=events.filter(e=>BigInt(e.seq)>BigInt(through)).length
      notify();return unread
    },
    async send({text,clientMessageId=crypto.randomUUID()}){
      if(!text?.trim()||text.length>1000)throw Error('invalid-message')
      if(phase!=='connected')throw Error('reconnecting')
      const prior=pending.get(clientMessageId)
      if(prior){
        if(prior.text!==text.trim())throw Object.assign(Error('id-conflict'),{code:'id-conflict'})
        return prior.promise
      }
      const entry={text:text.trim()}
      entry.promise=new Promise((resolve,reject)=>Object.assign(entry,{resolve,reject}))
      entry.timer=setTimeout(()=>fail(clientMessageId,'delivery-unknown'),12000)
      pending.set(clientMessageId,entry)
      send({chat:{message:text.trim(),clientMessageId,mode}})
      return entry.promise
    },
    mount({presentation='bubble'}={}){
      if(component)return component
      const root=document.createElement('div')
      root.id='nc-room-chat'
      const dom=root.attachShadow({mode:'open'})
      const style=document.createElement('style')
      style.nonce=nonce
      style.textContent=`
        :host{all:initial;position:fixed;z-index:2147483647;right:max(12px,env(safe-area-inset-right));bottom:max(12px,env(safe-area-inset-bottom));font:14px/1.55 system-ui;color:#ecf7fa;pointer-events:auto}
        *{box-sizing:border-box} [hidden]{display:none!important}
        button,input{font:inherit;color:inherit;border:0;border-radius:10px;padding:9px 13px;min-height:42px}
        button{cursor:pointer;background:#146357}button:hover{background:#197e70}
        button:focus-visible,input:focus{outline:2px solid #72e1cc}
        #ball,section{box-shadow:0 6px 24px #020b1250;border:1px solid #99b7bf44}
        #ball{border-radius:24px;font-weight:600}
        section{background:#13222bf5;border-radius:16px;padding:12px;width:min(342px,calc(100vw - 24px))}
        header,form{display:flex;gap:8px;align-items:center}header b,input{flex:1;min-width:0}
        header button{background:transparent;padding:3px 7px;min-height:40px}
        header button:hover{background:#ffffff1c}
        header{flex-wrap:wrap;gap:3px;border-bottom:1px solid #ffffff20}
        #size{display:inline-flex;gap:6px;align-items:center;color:#93f2de}
        #size svg{width:16px;height:16px;stroke:currentColor;stroke-width:1.8;fill:none}
        #size[aria-pressed=true] svg{transform:rotate(180deg)}
        section{display:flex;flex-direction:column;max-height:calc(100dvh - 48px)}
        section ul{min-height:0}
        input{background:#233741;user-select:text}ul{padding:4px 0;margin:8px 0;list-style:none;height:min(240px,45vh);overflow:auto;overscroll-behavior:contain}
        li{padding:5px 2px;overflow-wrap:anywhere;white-space:pre-wrap;user-select:text}
        small,output{font-size:12px;color:#adbfcb}small{display:block}strong{color:#7fe3c6}
      `
      dom.append(style)
      const view=document.createElement('div')
      view.innerHTML='<button id="ball" aria-label="打开房间聊天">房间聊天</button><section hidden><header role="toolbar" aria-label="房间工具"><b>房间聊天</b><button id="size" type="button"><svg viewBox="0 0 20 20" aria-hidden="true"><path/></svg><span></span></button><button type="button" id="hide" aria-label="收起聊天">收起</button></header><output></output><ul aria-live="polite"></ul><form><input aria-label="房间发言" placeholder="发送到本场" maxlength="1000" required><button type="button">发送</button></form></section>'
      dom.append(view)
      const get=s=>view.querySelector(s),ball=get('#ball'),panel=get('section'),input=get('input'),list=get('ul'),label=get('output')
      const size=get('#size')
      const unwatch=fullscreen.onChange(active=>{
        size.setAttribute('aria-pressed',String(active))
        get('#size span').textContent=active?'退出全屏':'全屏'
        get('#size path').setAttribute('d',active?'M7 2V7H2M13 2V7H18M7 18V13H2M13 18V13H18':'M2 7V2H7M13 2H18V7M2 13V18H7M13 18H18V13')
      })
      size.onclick=()=>fullscreen.toggle().catch(()=>{label.textContent='全屏切换失败，请再试一次'})
      const toggle=on=>{
        open=on;ball.hidden=on;panel.hidden=!on
        if(on){
          if(document.pointerLockElement)document.exitPointerLock()
          unread=0;list.scrollTop=list.scrollHeight;input.focus()
        }else{input.blur();ball.textContent='房间聊天'}
      }
      for(const name of ['keydown','keyup','keypress','click','mousedown','mouseup','pointerdown','pointerup','wheel','touchstart','touchend'])
        dom.addEventListener(name,e=>{e.stopPropagation();if(name==='keydown'&&e.key==='Escape')toggle(false)})
      ball.onclick=()=>toggle(true);get('#hide').onclick=()=>toggle(false)
      const types={'member.online':'上线','member.ready':'已准备','member.suspended':'下线 · 暂离','member.resumed':'原席恢复','member.left':'正式离场','room.restored':'房间已恢复','room.migrating':'房间换线中'}
      const stop=bind('0',e=>{
        const li=document.createElement('li'),who=e.data.member||e.actor
        const time=new Date(e.recordedAt).toLocaleTimeString()
        const name=who.displayName||''
        if(e.type==='chat.message'){
          const title=document.createElement('strong')
          title.textContent=name+' · '+time
          li.append(title,document.createElement('br'),e.data.text)
        }else{
          const info=document.createElement('small')
          info.textContent=[time,name,types[e.type]].filter(Boolean).join(' · ')
          li.append(info)
        }
        list.append(li)
        if(list.children.length>500)list.firstChild.remove()
        list.scrollTop=list.scrollHeight
      },s=>{
        ball.textContent='房间聊天'+(s.unread?' · '+s.unread:'')
        input.disabled=s.phase!=='connected'
        if(input.disabled)label.textContent=s.phase==='gap'?'记录暂不可用':'正在连接…'
        else if(['正在连接…','记录暂不可用'].includes(label.textContent))label.textContent='已连接'
      })
      let draft
      input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();get('form button').click()}}
      get('form button').onclick=async e=>{
        e.preventDefault()
        if(!input.value.trim()||input.disabled)return
        if(draft?.text!==input.value)draft={text:input.value,clientMessageId:crypto.randomUUID()}
        const current=draft
        label.textContent='发送中…'
        try{
          await api.send(current)
          if(input.value===current.text)input.value=''
          draft=null;label.textContent='已送达'
        }catch{label.textContent='未确认，请重试'}
      }
      document.body.append(root)
      toggle(presentation==='window')
      integration('builtin')
      component={open:()=>toggle(true),collapse:()=>toggle(false),dispose:()=>{stop();unwatch();root.remove();component=null}}
      return component
    }
  }
  return Object.freeze(api)
}
