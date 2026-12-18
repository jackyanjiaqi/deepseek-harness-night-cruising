// Shared interpretation for the DSH sign page and its history query.
export function retryOutcome(found){
  if(!found)return null
  const blocked=found.reviewState==='rejected'||found.state==='rejected'||found.state==='ended'||
    found.deploymentState==='ended'||found.deploymentState==='closed'||found.state==='revoked'||found.state==='self-invite'
  if(blocked)return {blocked:true,message:found.statusText||'审核未通过'}
  if(found.delivery!=='bearer-ticket' || found.holderName)
    return {blocked:false,result:{mode:found.delivery,offerId:found.offerId,ticketId:found.ticketId,
      collected:!!(found.holderName&&found.ticketId)}}
  return null
}
export function queryText(found){
  if(!found)return '尚未查到签发记录'
  const legacy=found.holderName&&found.ticketId?'已签发、已领取':'已签发'
  return found.label+' · '+legacy+(found.statusText?' · '+found.statusText:'')+' · '+(found.ticketId||found.offerId)
}
