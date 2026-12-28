// One store per platform origin and signing identity. Only /account/me for the
// live bearer session supplies the server half needed to unlock the device key.
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, hkdfSync, randomBytes } from 'node:crypto'
import { closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { digest, problem, request } from './identity.js'

function wrappingKey(site,id,secret){
  return Buffer.from(hkdfSync('sha256',Buffer.from(secret),Buffer.from(site.pin),
    Buffer.from(JSON.stringify(['dsh/remember-device/v1',site.origin,id.subId,id.devicePub,id.refreshExpiresAt])),32))
}

export class RememberedSessions {
  constructor(dir) {
    const file=path.join(dir,'remembered.sqlite')
    closeSync(openSync(file,'a',0o600))
    this.db=new DatabaseSync(file)
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS remembered_login(subId TEXT PRIMARY KEY, displayName TEXT, domainId TEXT NOT NULL,
        devicePub TEXT NOT NULL, refreshToken TEXT NOT NULL, refreshExpiresAt INTEGER NOT NULL, sealed BLOB NOT NULL);
      DROP TABLE IF EXISTS session;
      COMMIT;`)
  }
  list() {
    return this.db.prepare('SELECT * FROM remembered_login ORDER BY rowid').all().map(row=>({...row,peerId:row.subId+'/'+row.devicePub}))
  }
  save(site,id,secret) {
    const iv=randomBytes(12), key=wrappingKey(site,id,secret)
    const der=id.privateKey.export({type:'pkcs8',format:'der'})
    try{
      const cipher=createCipheriv('aes-256-gcm',key,iv)
      const encrypted=Buffer.concat([cipher.update(der),cipher.final()])
      const sealed=Buffer.concat([iv,cipher.getAuthTag(),encrypted])
      this.db.prepare('INSERT OR REPLACE INTO remembered_login(subId,displayName,domainId,devicePub,refreshToken,refreshExpiresAt,sealed) VALUES(?,?,?,?,?,?,?)')
        .run(id.subId,id.displayName,id.domainId,id.devicePub,id.refreshToken,id.refreshExpiresAt,sealed)
      return sealed
    }finally{der.fill(0);key.fill(0)}
  }
  forget(id){this.db.prepare('DELETE FROM remembered_login WHERE subId=? AND refreshToken=?').run(id.subId,id.refreshToken)}
  // WS renew rotates only the refresh token; refreshExpiresAt (the wrapping
  // key input) is unchanged, so the sealed device key stays usable.
  updateRefresh(subId,refreshToken,refreshExpiresAt){
    this.db.prepare('UPDATE remembered_login SET refreshToken=?,refreshExpiresAt=? WHERE subId=?')
      .run(refreshToken,refreshExpiresAt,subId)
  }
  close(){this.db.close()}
}

export async function exchange(site,id,action='refresh') {
  return request(site,action==='logout'?'/auth/refresh/logout':'/auth/refresh',{},id.refreshToken)
}

export function unlockDevice(site,id,profile) {
  if(profile.subId!==id.subId || profile.domainId!==id.domainId || profile.devicePub!==id.devicePub ||
      typeof profile.csrfToken!=='string' || !profile.csrfToken)throw problem(401,'remembered-session-expired')
  const key=wrappingKey(site,id,profile.csrfToken)
  let der
  try{
    const decipher=createDecipheriv('aes-256-gcm',key,id.sealed.subarray(0,12))
    decipher.setAuthTag(id.sealed.subarray(12,28))
    der=Buffer.concat([decipher.update(id.sealed.subarray(28)),decipher.final()])
    const privateKey=createPrivateKey({key:der,type:'pkcs8',format:'der'})
    if(digest(createPublicKey(privateKey).export({type:'spki',format:'der'})).slice(0,22)!==id.devicePub)throw Error('key mismatch')
    return privateKey
  }catch{throw problem(401,'remembered-session-expired')}
  finally{der?.fill(0);key.fill(0)}
}
