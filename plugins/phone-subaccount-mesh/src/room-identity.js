import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,mkdir,readFile,rename,rm} from 'node:fs/promises'
import {isIP} from 'node:net'
import {join} from 'node:path'
import {X509Certificate,createPrivateKey,createHash,sign} from 'node:crypto'
import {canonical} from './domain.js'
import {problem} from './identity.js'

const exec=promisify(execFile)
export const sha=value=>createHash('sha256').update(value).digest('hex')
export async function roomIdentity(client,roomId,hostname,credentialId) {
  if(typeof roomId!=='string'|| !/^[\w-]{1,100}$/.test(roomId))throw problem(400,'invalid-room')
  const root=join(client.config.dataDir,'room-keys')
  const dir=join(root,sha(canonical([client.id.subId,client.id.devicePub,roomId,...(credentialId?[credentialId]:[])])))
  let certFile=process.env.NC_ROOM_TLS_CERT_FILE,keyFile=process.env.NC_ROOM_TLS_KEY_FILE
  if(Boolean(certFile)!==Boolean(keyFile))throw problem(400,'invalid-room-certificate')
  if(!certFile){
    certFile=join(dir,'cert.pem');keyFile=join(dir,'key.pem')
    await mkdir(root,{recursive:true,mode:0o700})
    try{await readFile(certFile)}catch(e){
      if(e.code!=='ENOENT')throw e
      const temp=await mkdtemp(join(root,'.new-'))
      try{
        const san=['DNS:localhost','IP:127.0.0.1']
        if(hostname && !['localhost','127.0.0.1'].includes(hostname)){
          if(isIP(hostname))san.push('IP:'+hostname)
          else if(/^[a-z0-9.-]+$/i.test(hostname))san.push('DNS:'+hostname)
          else throw problem(400,'invalid-room-origin')
        }
        await exec('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-pkeyopt','ec_param_enc:named_curve','-nodes','-days','365',
          '-subj','/CN=localhost','-addext','subjectAltName='+san.join(','),'-addext','basicConstraints=critical,CA:FALSE',
          '-addext','keyUsage=critical,digitalSignature','-addext','extendedKeyUsage=serverAuth',
          '-keyout',join(temp,'key.pem'),'-out',join(temp,'cert.pem')])
        try{await rename(temp,dir)}catch(err){if(!['EEXIST','ENOTEMPTY'].includes(err.code))throw err}
      }finally{await rm(temp,{recursive:true,force:true})}
    }
  }
  const [cert,key]=await Promise.all([readFile(certFile),readFile(keyFile)])
  const x509=new X509Certificate(cert), privateKey=createPrivateKey(key)
  if(!x509.checkPrivateKey(privateKey) || privateKey.asymmetricKeyDetails?.namedCurve!=='prime256v1')throw problem(400,'invalid-room-certificate')
  return {cert,key,roomCert:x509.raw.toString('base64url'),certHash:sha(x509.raw),
    sign:(purpose,value)=>sign('sha256',Buffer.from(canonical([purpose,value])),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')}
}
