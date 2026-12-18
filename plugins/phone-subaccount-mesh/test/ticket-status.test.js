import assert from 'node:assert/strict'
import test from 'node:test'
import {queryText,retryOutcome} from '../web/ticket-status.js'

const base={offerId:'offer-1',label:'官方试玩',delivery:'private-pretest',holderName:'官方审核员',ticketId:'ticket-1',state:'issued'}

test('DSH sign page history and retry understand rejected, ended, closed and pending statuses',()=>{
  const rejected={...base,reviewState:'rejected',reviewReason:'network',reviewReasonText:'网络不可达',deploymentState:'live',
    statusText:'已领取 · 审核未通过（网络不可达）'}
  const outcome=retryOutcome(rejected)
  assert.equal(outcome.blocked,true)
  assert.equal(outcome.message,'已领取 · 审核未通过（网络不可达）')
  assert.equal(outcome.message.includes('network'),false)
  assert.match(queryText(rejected),/已签发、已领取/)
  assert.match(queryText(rejected),/审核未通过（网络不可达）/)
  for(const deploymentState of ['ended','closed']){
    const found={...base,deploymentState,statusText:deploymentState==='ended'?'已领取 · 原审核部署已失效':'已领取 · 活动已关闭'}
    const blocked=retryOutcome(found)
    assert.equal(blocked.blocked,true)
    assert.equal(blocked.message,found.statusText)
  }
  const offline={...base,deploymentState:'offline',reviewState:'pending',statusText:'已领取 · 待审核 · 房主暂时离线'}
  assert.equal(retryOutcome(offline).blocked,false)
  assert.match(queryText(offline),/房主暂时离线/)
  const live={...base,deploymentState:'live',reviewState:'pending',statusText:'已领取 · 待审核'}
  assert.equal(retryOutcome(live).blocked,false)
  assert.equal(retryOutcome(live).result.collected,true)
  const pendingGrant={offerId:'offer-2',label:'官方试玩',delivery:'private-pretest',holderName:'官方审核员',state:'invited',
    reviewState:'pending',deploymentState:'live',statusText:'待领取 · 待审核'}
  assert.equal(retryOutcome(pendingGrant).blocked,false)
  assert.equal(retryOutcome(pendingGrant).result.mode,'private-pretest')
  assert.equal(queryText(null),'尚未查到签发记录')
})
