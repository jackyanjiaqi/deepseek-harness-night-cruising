import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceProvider } from '../src/workspaces.js'

test('a workspace capability does not override a phone device type', async () => {
  const client = {
    id:{subId:'account',devicePub:'local'},config:{pin:'issuer'},presence:{},
    async api(route) {
      if (route==='/account/avatar') return {}
      return {items:[
        {devicePub:'current',deviceType:'phone'},
        {devicePub:'older',deviceType:'client',deviceName:'Flutter'},
        {devicePub:'dsh',deviceType:'client'},
        {devicePub:'desktop',deviceType:'desktop',deviceName:'Flutter'},
      ]}
    },
    async peers() {
      return ['current','older','dsh'].map(devicePub=>({devicePub,subId:'account',workspaceReader:1}))
    },
  }
  const provider=workspaceProvider({clients:new Map([['account',client]])})
  const {peers}=await provider.list()
  assert.deepEqual(peers.map(p=>p.deviceType),['phone','phone','desktop','desktop'])
  assert.deepEqual(peers.map(p=>p.readable),[true,true,true,false])
})
