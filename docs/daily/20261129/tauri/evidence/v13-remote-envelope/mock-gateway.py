import json, http.server, urllib.parse, sys, datetime
LOG = open(sys.argv[2], 'a', encoding='utf-8')
COOKIE = 'dsh-auth-mock=mock-cookie-value'
def log(msg):
    line = f"{datetime.datetime.now().isoformat(timespec='seconds')} {msg}"
    print(line, flush=True); LOG.write(line + '\n'); LOG.flush()
def envelope_ok(body):
    try: data = json.loads(body or '{}')
    except Exception as e: return None, f'body not json: {e}'
    payload = data.get('payload')
    if not isinstance(payload, dict) or len(payload) != 1 or 'args' not in payload:
        return None, 'Remote payload must contain exactly one plain-object args field'
    args = payload['args']
    if not isinstance(args, dict): return None, 'payload.args must be plain object'
    method = data.get('method')
    if method == 'account/getProfile':
        client = args.get('client')
        if not isinstance(client, dict): return None, 'account/getProfile args.client missing'
        if not isinstance(client.get('version'), str): return None, 'args.client.version missing'
        if client.get('locale') != 'zh': return None, 'args.client.locale must be zh'
        if not isinstance(client.get('timezoneOffsetSeconds'), int): return None, 'args.client.timezoneOffsetSeconds missing'
    if method == 'account/getState':
        if args != {}: return None, 'account/getState args must be empty object'
    return data, None
class Handler(http.server.BaseHTTPRequestHandler):
    def _send(self, status, body='', extra=None):
        self.send_response(status)
        for k, v in (extra or {}).items(): self.send_header(k, v)
        self.send_header('Content-Length', str(len(body.encode())))
        self.end_headers(); self.wfile.write(body.encode())
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        log(f'GET {self.path} cookie={self.headers.get("Cookie") or "-"}')
        if parsed.path == '/' and 'token=' in (parsed.query or ''):
            self._send(303, '', {'Location': './', 'Set-Cookie': COOKIE + '; Path=/; HttpOnly; SameSite=Strict'})
        elif parsed.path == '/account-mesh/api/state':
            state = {"status":"ready","peers":[{"deviceId":"host-mock","name":"Mock dsh host","link":"open","verified":True,"rttMs":7,"source":"lan","transfer":{"calls":1,"sentBytes":10,"receivedBytes":20}}],"channels":{"lan":{"announces":4,"replies":4}},"transfers":[]}
            self._send(200, json.dumps(state), {'Content-Type':'application/json'})
        else:
            self._send(404, 'not found')
    def do_POST(self):
        length = int(self.headers.get('Content-Length') or 0)
        body = self.rfile.read(length).decode('utf-8', 'replace')
        log(f'POST {self.path} cookie={self.headers.get("Cookie") or "-"} body={body[:400]}')
        data, error = envelope_ok(body)
        if error:
            log(f'REJECT gateway/internal: {error}')
            resp = {"type":"server-response","rpcId":(data or {}).get("rpcId","mock"),"result":{"ok":False,"error":{"code":"gateway/internal","message":error}}}
            self._send(200, json.dumps(resp), {'Content-Type':'application/json'}); return
        method = data.get('method')
        if method == 'account/getProfile':
            resp = {"type":"server-response","rpcId":data.get("rpcId","mock"),"result":{"ok":True,"value":{"status":"ready","value":{"id":"mock-user-1","name":"Mock 用户","contact":None,"avatarUrl":None}}}}
            log('ACCEPT account/getProfile envelope=OK')
        elif method == 'account/getState':
            resp = {"type":"server-response","rpcId":data.get("rpcId","mock"),"result":{"ok":True,"value":{"status":"ready","value":{"id":"mock-user-1","loggedIn":True}}}}
            log('ACCEPT account/getState args={} envelope=OK')
        else:
            resp = {"type":"server-response","rpcId":data.get("rpcId","mock"),"result":{"ok":False,"error":{"code":"gateway/unknown","message":"unknown method"}}}
        self._send(200, json.dumps(resp), {'Content-Type':'application/json'})
    def log_message(self, *args): pass
http.server.ThreadingHTTPServer(('0.0.0.0', int(sys.argv[1])), Handler).serve_forever()
