// Service streams over the authenticated subaccount link.
// A service is registered locally with an authorize callback; describe/open
// are checked live against the platform peer list, while data frames are only
// accepted for an already-authorized active stream. Every byte is carried in
// bounded chunks with per-direction credits; there is no idle timer and no
// request/response size cap.
import { randomUUID } from 'node:crypto';
import { problem } from './identity.js';

export const SERVICE_CHUNK = 16 * 1024;
export const SERVICE_WINDOW = 4;
export const SERVICE_BASE64_LIMIT = Math.ceil(SERVICE_CHUNK / 3) * 4;
export const ERROR_BATCH_MAX_IDS = 128;

export class Window {
  constructor(size = SERVICE_WINDOW) { this.size = size; this.used = 0; this.waiters = []; }
  acquire(signal) {
    if (signal?.aborted) return Promise.reject(problem(499, 'cancelled'));
    if (this.used < this.size) { this.used++; return Promise.resolve(); }
    return new Promise((resolve, reject) => {
      const waiter = {};
      const onAbort = () => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(problem(499, 'cancelled'));
      };
      waiter.resolve = () => { signal?.removeEventListener('abort', onAbort); resolve(); };
      waiter.reject = error => { signal?.removeEventListener('abort', onAbort); reject(error); };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(waiter);
    });
  }
  credit(n = 1) {
    if (!Number.isSafeInteger(n) || n < 1) return;
    n = Math.min(n, this.size);
    this.used = Math.max(0, this.used - n);
    while (this.waiters.length && this.used < this.size) {
      this.used++;
      this.waiters.shift().resolve();
    }
  }
  close(error) { for (const waiter of this.waiters.splice(0)) waiter.reject(error); }
}

export const SERVICE_HEADERS = new Set(['content-type', 'accept', 'openai-beta', 'x-request-id']);
export const RESPONSE_HEADERS = new Set(['content-type', 'cache-control', 'x-request-id']);

export function filterServiceHeaders(headers) {
  const result = {};
  if (headers && typeof headers === 'object') {
    for (const [name, value] of Object.entries(headers)) {
      const key = name.toLowerCase();
      if (SERVICE_HEADERS.has(key) && typeof value === 'string') result[key] = value;
    }
  }
  return result;
}

export function filterResponseHeaders(headers) {
  const result = {};
  if (headers && typeof headers === 'object') {
    for (const [name, value] of Object.entries(headers)) {
      const key = name.toLowerCase();
      if (RESPONSE_HEADERS.has(key) && typeof value === 'string') result[key] = value;
    }
  }
  return result;
}

export async function matchServicePath(service, method, path) {
  if (typeof service.match === 'function') return !!(await service.match(method, path));
  if (service.paths?.includes(method + ' ' + path)) return true;
  const responseId = /^\/v1\/responses\/([\w.-]+)$/.exec(path);
  return !!responseId && (method === 'GET' || method === 'DELETE') && service.paths?.includes(method + ' /v1/responses/:id');
}

export class BoundedQueue {
  constructor(limit = SERVICE_WINDOW, onConsume = null) {
    this.limit = limit; this.onConsume = onConsume; this.items = []; this.readWaiters = [];
    this.ended = false; this.error = null;
  }
  tryPush(item) {
    if (this.ended || this.error || this.items.length >= this.limit) return false;
    this.items.push(item);
    this.wakeRead();
    return true;
  }
  wakeRead() {
    while (this.readWaiters.length && this.items.length) {
      const item = this.items.shift();
      this.readWaiters.shift().resolve({ value: item, done: false });
      this.onConsume?.();
    }
  }
  end() {
    this.ended = true;
    for (const waiter of this.readWaiters.splice(0)) waiter.resolve({ value: undefined, done: true });
  }
  fail(error) {
    this.error = error;
    this.items.length = 0;
    for (const waiter of this.readWaiters.splice(0)) waiter.reject(error);
  }
  async next() {
    if (this.items.length) { const value = this.items.shift(); this.onConsume?.(); return { value, done: false }; }
    if (this.error) throw this.error;
    if (this.ended) return { value: undefined, done: true };
    return await new Promise((resolve, reject) => this.readWaiters.push({ resolve, reject }));
  }
  async *[Symbol.asyncIterator]() {
    while (true) {
      const item = await this.next();
      if (item.done) return;
      yield item.value;
    }
  }
}

const STREAM_ID = /^[\w-]{1,64}$/;
const validStreamId = value => typeof value === 'string' && STREAM_ID.test(value);
const validGeneration = value => Number.isSafeInteger(value) && value >= 0;

export class ServiceHub {
  constructor(client) {
    this.client = client;
    this.services = new Map();
    this.outgoing = new Map();
    this.incoming = new Map();
    this.describes = new Map();
    this.generationCounter = 0;
    this.meshEpoch = 0;
    // Each register() creates its own {service, epoch} object. A disposer only
    // ever touches the registration it created, never a replacement.
    this.serviceRegistrations = new Map();
    this.peerEpochs = new Map();
    this.peerCarrierEpochs = new Map();
    // Max generation of finished streams per peer/carrier/direction. Bulk
    // fallback frames must cover streams whose local state is already gone
    // (e.g. many cancellations whose terminal frames overflow the outbox).
    this.finishedGenerations = new Map();
  }

  peerEpochOf(peerId) { return this.peerEpochs.get(peerId) ?? 0; }
  carrierEpochOf(peerId, carrier) { return this.peerCarrierEpochs.get(peerId + '|' + carrier) ?? 0; }

  recordFinished(direction, state) {
    if (!state || !Number.isSafeInteger(state.generation)) return;
    const key = state.peer.peerId + '|' + state.carrier + '|' + direction;
    const previous = this.finishedGenerations.get(key);
    if (!previous || previous.generation < state.generation) {
      this.finishedGenerations.set(key, { generation: state.generation, peer: state.peer });
    }
  }

  finishedFloor(direction, peerId, carrier) {
    const entry = this.finishedGenerations.get(peerId + '|' + carrier + '|' + direction);
    if (!entry) return null;
    return { peer: entry.peer ?? this.client.peerCache.get(peerId), carrier, generation: entry.generation };
  }

  register(service) {
    if (!service || typeof service.id !== 'string' || !service.id || service.id.length > 64 ||
        typeof service.handle !== 'function' || typeof service.authorize !== 'function') {
      throw problem(400, 'invalid-service');
    }
    const previousRegistration = this.serviceRegistrations.get(service.id);
    if (previousRegistration) {
      // Same-id replacement: invalidate the old registration, close the
      // streams that belong to it, then install a fresh registration object.
      previousRegistration.epoch++;
      const oldStates = [...this.incoming.values()].filter(state => state.registration === previousRegistration);
      for (const state of oldStates) this.closeProvider(state, problem(503, 'service-replaced'), false);
      this.notifyClosed(oldStates, problem(503, 'service-replaced'), service.id);
    }
    const registration = { service, epoch: 0 };
    this.serviceRegistrations.set(service.id, registration);
    this.services.set(service.id, service);
    return () => {
      // The old disposer only advances its own registration and closes the
      // streams bound to that registration object.
      registration.epoch++;
      if (this.serviceRegistrations.get(service.id) === registration) {
        this.serviceRegistrations.delete(service.id);
        if (this.services.get(service.id) === service) this.services.delete(service.id);
      }
      const states = [...this.incoming.values()].filter(state => state.registration === registration);
      for (const state of states) this.closeProvider(state, problem(503, 'service-unregistered'), false);
      this.notifyClosed(states, problem(503, 'service-unregistered'), service.id);
    };
  }

  async allowed(peer, service) {
    if (typeof service?.authorize !== 'function') return false;
    try { return !!(await service.authorize(peer)); }
    catch { return false; }
  }

  closeService(serviceId, error = problem(503, 'service-closed'), notify = true, scope = 'incoming') {
    if (scope === 'incoming' || scope === 'both') {
      // Only closing the local-provider direction invalidates the incoming
      // registration epoch; scope='outgoing' must not disturb local handlers.
      const registration = this.serviceRegistrations.get(serviceId);
      if (registration) registration.epoch++;
      const states = [...this.incoming.values()].filter(state => state.service.id === serviceId);
      for (const state of states) this.closeProvider(state, error, false);
      if (notify) this.notifyClosed(states, error, serviceId);
    }
    if (scope === 'outgoing' || scope === 'both') {
      const states = [...this.outgoing.values()].filter(state => state.serviceId === serviceId);
      for (const state of states) this.failOutgoing(state, error);
      if (notify) this.notifyCancelled(states, error, serviceId);
    }
  }

  notifyClosed(states, error, serviceId = null, carrier = null, floor = null) {
    const groups = new Map();
    for (const state of states) {
      if (!this.client.peerCache.has(state.peer.peerId)) continue;
      if (state.carrier === 'webrtc' && !this.client.direct(state.peer)?.ready) continue;
      const key = state.peer.peerId + '|' + state.carrier;
      const group = groups.get(key) ?? { peer: state.peer, carrier: state.carrier, states: [] };
      group.states.push(state);
      groups.set(key, group);
    }
    if (floor && floor.peer) {
      const key = floor.peer.peerId + '|' + floor.carrier;
      const group = groups.get(key) ?? { peer: floor.peer, carrier: floor.carrier, states: [] };
      group.floor = Math.max(group.floor ?? -1, floor.generation);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      if (!this.client.peerCache.has(group.peer.peerId)) continue;
      if (group.carrier === 'webrtc' && !this.client.direct(group.peer)?.ready) continue;
      // close-all closes the consumer's outgoing streams, whose generation is
      // the peer's counter and therefore comes only from incoming states.
      const active = group.states.reduce((max, state) => Math.max(max, state.generation ?? 0), 0);
      const generation = Math.max(active, group.floor ?? -1);
      if (generation < 0) continue;
      void this.client.sendService(group.peer, {
        kind: 'close-all', ...(serviceId ? { serviceId } : {}), ...(carrier ? { carrier } : {}),
        generation, status: error?.status ?? 403, code: error?.code ?? 'stream-closed', message: 'streams closed by provider',
      }, group.carrier).catch(() => {});
    }
  }

  notifyCancelled(states, error, serviceId = null, carrier = null, floor = null) {
    const groups = new Map();
    for (const state of states) {
      if (!this.client.peerCache.has(state.peer.peerId)) continue;
      if (state.carrier === 'webrtc' && !this.client.direct(state.peer)?.ready) continue;
      const key = state.peer.peerId + '|' + state.carrier;
      const group = groups.get(key) ?? { peer: state.peer, carrier: state.carrier, states: [] };
      group.states.push(state);
      groups.set(key, group);
    }
    if (floor && floor.peer) {
      const key = floor.peer.peerId + '|' + floor.carrier;
      const group = groups.get(key) ?? { peer: floor.peer, carrier: floor.carrier, states: [] };
      group.floor = Math.max(group.floor ?? -1, floor.generation);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      if (!this.client.peerCache.has(group.peer.peerId)) continue;
      if (group.carrier === 'webrtc' && !this.client.direct(group.peer)?.ready) continue;
      // cancel-all closes the provider's incoming handlers, whose generation
      // is this machine's counter and therefore comes only from outgoing states.
      const active = group.states.reduce((max, state) => Math.max(max, state.generation ?? 0), 0);
      const generation = Math.max(active, group.floor ?? -1);
      if (generation < 0) continue;
      void this.client.sendService(group.peer, {
        kind: 'cancel-all', ...(serviceId ? { serviceId } : {}), ...(carrier ? { carrier } : {}),
        generation, reason: error?.code ?? 'revoked',
      }, group.carrier).catch(() => {});
    }
  }

  isActiveStream(peerId, streamId, carrier) {
    if (typeof streamId !== 'string') return false;
    const outgoing = this.outgoing.get(streamId);
    if (outgoing?.peer.peerId === peerId) return outgoing.carrier === carrier;
    const incoming = this.incoming.get(streamId);
    return incoming?.peer.peerId === peerId && incoming.carrier === carrier;
  }

  // Close every active stream and pending describe of one subaccount's peers.
  // Used when an allowedSubIds grant is removed: policy changes must revoke
  // already-running streams, not only reject new opens.
  closeSubId(subId, error = problem(403, 'subaccount-revoked'), notify = true) {
    if (typeof subId !== 'string' || !subId) return;
    const peers = new Set();
    for (const state of [...this.incoming.values(), ...this.outgoing.values()]) {
      if (state.peer?.subId === subId) peers.add(state.peer.peerId);
    }
    for (const job of this.describes.values()) {
      if (job.peerId.startsWith(subId + '/')) peers.add(job.peerId);
    }
    for (const peer of this.client.peerCache.values()) {
      if (peer.subId === subId) peers.add(peer.peerId);
    }
    for (const peerId of peers) this.closePeer(peerId, error, notify);
  }

  async describe(peerId, { signal } = {}) {
    const mesh = this.meshEpoch
    const peerEpoch = this.peerEpochOf(peerId)
    const peer = await this.client.permitted(peerId);
    // A closePeer/closeAll that lands while permitted() is in flight must not
    // leave a freshly registered describe job waiting forever.
    if (this.meshEpoch !== mesh || this.peerEpochOf(peerId) !== peerEpoch) throw problem(403, 'peer-unavailable')
    this.client.peerCache.set(peer.peerId, peer);
    const id = randomUUID();
    return await new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(problem(499, 'cancelled')); return; }
      const onAbort = () => {
        this.describes.delete(id);
        reject(problem(499, 'cancelled'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      const job = {
        peerId: peer.peerId,
        resolve: value => { signal?.removeEventListener('abort', onAbort); resolve(value); },
        reject: error => { signal?.removeEventListener('abort', onAbort); reject(error); },
      };
      this.describes.set(id, job);
      this.client.relayService(peer.peerId, { kind: 'describe', id }).catch(error => {
        if (this.describes.get(id) !== job) return;
        this.describes.delete(id);
        job.reject(error);
      });
    });
  }

  async open(peerId, serviceId, request = {}) {
    const mesh = this.meshEpoch
    const peerEpoch = this.peerEpochOf(peerId)
    const peer = await this.client.permitted(peerId);
    if (this.meshEpoch !== mesh || this.peerEpochOf(peerId) !== peerEpoch) throw problem(403, 'peer-unavailable')
    this.client.peerCache.set(peer.peerId, peer);
    const id = randomUUID();
    const generation = ++this.generationCounter;
    const carrier = this.client.direct(peer)?.ready ? 'webrtc' : 'relay';
    if (carrier === 'relay') {
      this.client.linkStates?.set(peer.peerId, 'relay');
      this.client.emit?.('link', { peerId: peer.peerId, state: 'relay' });
    }
    const controller = new AbortController();
    const external = request.signal;
    const onExternalAbort = () => controller.abort(external?.reason);
    if (external) {
      if (external.aborted) onExternalAbort();
      else external.addEventListener('abort', onExternalAbort, { once: true });
    }
    const signal = controller.signal;
    const state = {
      id, peer, serviceId, carrier, generation,
      method: String(request.method ?? 'GET').toUpperCase(), path: request.path,
      headers: request.headers ?? {},
      requestWindow: new Window(), responseWindow: new Window(),
      ready: Promise.withResolvers(), response: Promise.withResolvers(),
      queue: null, closed: false, finished: false, responseStarted: false,
      signal, controller,
    };
    // Both promises are settled on failure even when open() has already
    // returned/throws from the other one; mark rejections handled.
    state.ready.promise.catch(() => {});
    state.response.promise.catch(() => {});
    state.queue = new BoundedQueue(SERVICE_WINDOW, () => {
      if (!state.finished) {
        void this.client.sendService(state.peer, {
          kind: 'credit', streamId: state.id, direction: 'response', chunks: 1,
        }, state.carrier, state.signal).catch(error => this.cancelOutgoing(state, error));
      }
    });
    const abort = () => this.cancelOutgoing(state, problem(499, 'cancelled'));
    signal.addEventListener('abort', abort, { once: true });
    state.cleanup = () => {
      signal.removeEventListener('abort', abort);
      external?.removeEventListener('abort', onExternalAbort);
      this.outgoing.delete(id);
    };
    this.outgoing.set(id, state);
    if (signal.aborted) abort();
    try {
      await this.client.sendService(peer, {
        kind: 'open', streamId: id, serviceId, method: state.method, path: state.path,
        headers: state.headers, generation,
      }, carrier, signal);
      await state.ready.promise;
      this.pumpBody(state, request.body);
      const response = await state.response.promise;
      const body = (async function* (stream) {
        while (true) {
          const item = await stream.queue.next();
          if (item.done) return;
          yield item.value;
        }
      })(state);
      return {
        status: response.status, headers: response.headers, body,
        cancel: (reason = 'cancelled') => this.cancelOutgoing(state, problem(499, reason)),
      };
    } catch (error) {
      this.cancelOutgoing(state, error);
      throw error;
    }
  }

  async pumpBody(state, body) {
    let index = 0;
    try {
      if (body !== undefined && body !== null) {
        const chunks = Buffer.isBuffer(body) || body instanceof Uint8Array ? [body] : body;
        for await (const raw of chunks) {
          if (state.closed) return;
          const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
          for (let off = 0; off < bytes.length; off += SERVICE_CHUNK) {
            await state.requestWindow.acquire(state.signal);
            if (state.closed) return;
            await this.client.sendService(state.peer, {
              kind: 'request', streamId: state.id, index: index++,
              data: bytes.subarray(off, off + SERVICE_CHUNK).toString('base64'),
            }, state.carrier, state.signal);
          }
        }
      }
      if (!state.closed) await this.client.sendService(state.peer, { kind: 'request-end', streamId: state.id }, state.carrier, state.signal);
    } catch (error) { this.cancelOutgoing(state, error); }
  }

  finishOutgoing(state, error) {
    if (state.finished) return;
    state.finished = true;
    state.closed = true;
    this.recordFinished('outgoing', state);
    state.controller?.abort(error);
    state.requestWindow.close(error);
    state.responseWindow.close(error);
    state.ready.reject(error);
    state.response.reject(error);
    state.queue.fail(error);
    state.cleanup?.();
  }

  failOutgoing(state, error) { this.finishOutgoing(state, error); }

  cancelOutgoing(state, error) {
    if (state.finished) return;
    // Abort first so queued frames carrying this stream's signal are removed,
    // then tell the provider to stop the handler.
    this.finishOutgoing(state, error);
    void this.client.sendService(state.peer, {
      kind: 'cancel', streamId: state.id, reason: error.code ?? 'cancelled',
    }, state.carrier).catch(() => {});
  }

  async receive(peer, value, carrier) {
    if (!value || typeof value !== 'object') return;
    const streamless = ['describe', 'services', 'error-batch', 'cancel-batch', 'close-all', 'cancel-all'];
    if (!streamless.includes(value.kind) && !validStreamId(value.streamId)) return;
    if (value.kind === 'describe') return await this.receiveDescribe(peer, value);
    if (value.kind === 'services') {
      const job = this.describes.get(value.id);
      if (!job || job.peerId !== peer.peerId) return;
      this.describes.delete(value.id);
      job.resolve(Array.isArray(value.services) ? value.services : []);
      return;
    }
    if (value.kind === 'open') return await this.receiveOpen(peer, value, carrier);
    if (value.kind === 'open-ok') {
      const state = this.outgoing.get(value.streamId);
      if (state && state.peer.peerId === peer.peerId && state.carrier === carrier && !state.finished) state.ready.resolve();
      return;
    }
    if (value.kind === 'request') {
      const state = this.incoming.get(value.streamId);
      if (!state || state.peer.peerId !== peer.peerId || state.carrier !== carrier || typeof value.data !== 'string') return;
      if (state.bodyEnded || state.method !== 'POST') {
        this.closeProvider(state, problem(400, 'body-not-allowed'), true);
        return;
      }
      if (value.data.length > SERVICE_BASE64_LIMIT) {
        this.closeProvider(state, problem(413, 'chunk-too-large'), true);
        return;
      }
      const bytes = Buffer.from(value.data, 'base64');
      if (bytes.length === 0) return; // Zero-length request must not start a handler.
      if (bytes.length > SERVICE_CHUNK) {
        this.closeProvider(state, problem(413, 'chunk-too-large'), true);
        return;
      }
      if (!state.handlerStarted) { state.handlerStarted = true; void this.runHandler(state); }
      if (!state.bodyQueue.tryPush(bytes)) {
        this.closeProvider(state, problem(429, 'flow-control-violation'), true);
        return;
      }
      return;
    }
    if (value.kind === 'request-end') {
      const state = this.incoming.get(value.streamId);
      if (!state || state.peer.peerId !== peer.peerId || state.carrier !== carrier) return;
      if (state.bodyEnded) return;
      state.bodyEnded = true;
      if (!state.handlerStarted) { state.handlerStarted = true; void this.runHandler(state); }
      state.bodyQueue.end();
      return;
    }
    if (value.kind === 'credit') {
      const chunks = value.chunks ?? 1;
      if (!Number.isSafeInteger(chunks) || chunks < 1 || chunks > SERVICE_WINDOW) {
        if (value.direction === 'request') {
          const state = this.outgoing.get(value.streamId);
          if (state && state.peer.peerId === peer.peerId && state.carrier === carrier) this.cancelOutgoing(state, problem(429, 'flow-control-violation'));
        } else if (value.direction === 'response') {
          const state = this.incoming.get(value.streamId);
          if (state && state.peer.peerId === peer.peerId && state.carrier === carrier) this.closeProvider(state, problem(429, 'flow-control-violation'), true);
        }
        return;
      }
      if (value.direction === 'request') {
        const state = this.outgoing.get(value.streamId);
        if (state && state.peer.peerId === peer.peerId && state.carrier === carrier) state.requestWindow.credit(chunks);
      } else if (value.direction === 'response') {
        const state = this.incoming.get(value.streamId);
        if (state && state.peer.peerId === peer.peerId && state.carrier === carrier) state.responseWindow.credit(chunks);
      }
      return;
    }
    if (value.kind === 'response-start') {
      const state = this.outgoing.get(value.streamId);
      if (!state || state.peer.peerId !== peer.peerId || state.carrier !== carrier || state.finished) return;
      state.responseStarted = true;
      state.response.resolve({
        status: Number.isSafeInteger(value.status) ? value.status : 502,
        headers: filterResponseHeaders(value.headers),
      });
      return;
    }
    if (value.kind === 'response') {
      const state = this.outgoing.get(value.streamId);
      if (!state || state.peer.peerId !== peer.peerId || state.carrier !== carrier || typeof value.data !== 'string') return;
      if (value.data.length > SERVICE_BASE64_LIMIT) { this.cancelOutgoing(state, problem(413, 'chunk-too-large')); return; }
      const bytes = Buffer.from(value.data, 'base64');
      if (bytes.length === 0) return;
      if (bytes.length > SERVICE_CHUNK) { this.cancelOutgoing(state, problem(413, 'chunk-too-large')); return; }
      if (!state.queue.tryPush(bytes)) {
        this.cancelOutgoing(state, problem(429, 'flow-control-violation'));
        return;
      }
      return;
    }
    if (value.kind === 'response-end') {
      const state = this.outgoing.get(value.streamId);
      if (!state || state.peer.peerId !== peer.peerId || state.carrier !== carrier) return;
      if (!state.responseStarted) { this.finishOutgoing(state, problem(502, 'response-before-start')); return; }
      if (state.finished) return;
      state.finished = true;
      state.closed = true;
      state.requestWindow.close(problem(409, 'response-ended'));
      state.controller?.abort(problem(409, 'response-ended'));
      state.queue.end();
      state.cleanup?.();
      return;
    }
    if (value.kind === 'close-all') {
      if (value.serviceId !== undefined && (typeof value.serviceId !== 'string' || value.serviceId.length > 64)) return;
      if (value.carrier !== undefined && value.carrier !== 'webrtc' && value.carrier !== 'relay') return;
      if (value.generation !== undefined && !validGeneration(value.generation)) return;
      const error = problem(Number.isSafeInteger(value.status) ? value.status : 502, value.code ?? 'service-error');
      for (const state of [...this.outgoing.values()]) {
        if (state.peer.peerId !== peer.peerId) continue;
        if (value.serviceId && state.serviceId !== value.serviceId) continue;
        if (value.carrier && state.carrier !== value.carrier) continue;
        if (value.generation !== undefined && (state.generation ?? 0) > value.generation) continue;
        this.finishOutgoing(state, error);
      }
      return;
    }
    if (value.kind === 'cancel-all') {
      if (value.serviceId !== undefined && (typeof value.serviceId !== 'string' || value.serviceId.length > 64)) return;
      if (value.carrier !== undefined && value.carrier !== 'webrtc' && value.carrier !== 'relay') return;
      if (value.generation !== undefined && !validGeneration(value.generation)) return;
      for (const state of [...this.incoming.values()]) {
        if (state.peer.peerId !== peer.peerId) continue;
        if (value.serviceId && state.service.id !== value.serviceId) continue;
        if (value.carrier && state.carrier !== value.carrier) continue;
        if (value.generation !== undefined && (state.generation ?? 0) > value.generation) continue;
        this.closeProvider(state, null);
      }
      return;
    }
    if (value.kind === 'cancel-batch') {
      if (!Array.isArray(value.streamIds) || value.streamIds.length > ERROR_BATCH_MAX_IDS) return;
      for (const id of value.streamIds) {
        if (!validStreamId(id)) continue;
        const incoming = this.incoming.get(id);
        if (incoming && incoming.peer.peerId === peer.peerId && incoming.carrier === carrier) this.closeProvider(incoming, null);
      }
      return;
    }
    if (value.kind === 'error-batch') {
      if (!Array.isArray(value.streamIds) || value.streamIds.length > ERROR_BATCH_MAX_IDS) return;
      const error = problem(Number.isSafeInteger(value.status) ? value.status : 502, value.code ?? 'service-error');
      for (const id of value.streamIds) {
        if (!validStreamId(id)) continue;
        const outgoing = this.outgoing.get(id);
        if (outgoing && outgoing.peer.peerId === peer.peerId && outgoing.carrier === carrier) this.finishOutgoing(outgoing, error);
      }
      return;
    }
    if (value.kind === 'error') {
      const error = problem(Number.isSafeInteger(value.status) ? value.status : 502, value.code ?? 'service-error');
      const outgoing = this.outgoing.get(value.streamId);
      if (outgoing && outgoing.peer.peerId === peer.peerId && outgoing.carrier === carrier) { this.finishOutgoing(outgoing, error); return; }
      const incoming = this.incoming.get(value.streamId);
      if (incoming && incoming.peer.peerId === peer.peerId && incoming.carrier === carrier) this.closeProvider(incoming, null);
      return;
    }
    if (value.kind === 'cancel') {
      const incoming = this.incoming.get(value.streamId);
      if (incoming && incoming.peer.peerId === peer.peerId && incoming.carrier === carrier) this.closeProvider(incoming, null);
      const outgoing = this.outgoing.get(value.streamId);
      if (outgoing && outgoing.peer.peerId === peer.peerId && outgoing.carrier === carrier) this.failOutgoing(outgoing, problem(499, 'cancelled'));
    }
  }

  async receiveDescribe(peer, value) {
    if (typeof value.id !== 'string' || value.id.length > 64) return;
    const describeEpochs = { mesh: this.meshEpoch, peer: this.peerEpochOf(peer.peerId) };
    const current = () => this.meshEpoch === describeEpochs.mesh && this.peerEpochOf(peer.peerId) === describeEpochs.peer;
    const live = await this.client.permitted(peer.peerId).catch(() => null);
    if (!live || live.challenge !== peer.challenge) return;
    if (current()) this.client.peerCache.set(live.peerId, live);
    const candidates = [];
    for (const registration of [...this.serviceRegistrations.values()]) {
      if (!current()) break;
      const service = registration.service;
      for (let i = 0; i < 2; i++) {
        const serviceEpoch = registration.epoch;
        if (!await this.allowed(live, service)) break;
        if (!current() || this.serviceRegistrations.get(service.id) !== registration) break;
        if (registration.epoch === serviceEpoch) {
          candidates.push({ registration, serviceEpoch });
          break;
        }
      }
    }
    // Authorizing a later service may yield while an earlier one is revoked.
    const services = [];
    for (const { registration, serviceEpoch } of candidates) {
      if (!current()) break;
      const service = registration.service;
      if (registration.epoch !== serviceEpoch || this.serviceRegistrations.get(service.id) !== registration) continue;
      services.push({
        id: service.id, title: service.title ?? service.id, version: service.version ?? 1,
        protocol: service.protocol, paths: service.paths ?? [],
      });
    }
    try { await this.client.relayService(peer.peerId, { kind: 'services', id: value.id, services }); } catch {}
  }

  async receiveOpen(peer, value, carrier) {
    const sendError = (status, code) => {
      void this.client.sendService(peer, {
        kind: 'error', streamId: value.streamId, status, code, message: code,
      }, carrier).catch(() => {});
    };
    if (typeof value.serviceId !== 'string' || !value.serviceId || value.serviceId.length > 64 ||
        typeof value.method !== 'string' || typeof value.path !== 'string' || !value.path.startsWith('/')) {
      sendError(400, 'invalid-open');
      return;
    }
    const method = value.method.toUpperCase();
    const service = this.services.get(value.serviceId);
    const registration = this.serviceRegistrations.get(value.serviceId);
    const epochs = {
      mesh: this.meshEpoch,
      service: registration ? registration.epoch : 0,
      peer: this.peerEpochOf(peer.peerId),
      carrier: this.carrierEpochOf(peer.peerId, carrier),
    };
    const stale = () => this.meshEpoch !== epochs.mesh
      || this.serviceRegistrations.get(value.serviceId) !== registration
      || (registration && registration.epoch !== epochs.service)
      || this.peerEpochOf(peer.peerId) !== epochs.peer
      || this.carrierEpochOf(peer.peerId, carrier) !== epochs.carrier;
    const live = await this.client.permitted(peer.peerId).catch(() => null);
    if (!live || live.challenge !== peer.challenge) { sendError(403, 'peer-offline'); return; }
    this.client.peerCache.set(live.peerId, live);
    if (!service || !registration) { sendError(403, 'forbidden'); return; }
    if (this.services.get(value.serviceId) !== service || this.serviceRegistrations.get(value.serviceId) !== registration) {
      sendError(503, 'service-unavailable'); return;
    }
    if (!await this.allowed(live, service)) { sendError(403, 'forbidden'); return; }
    if (stale()) { sendError(503, 'policy-changed'); return; }
    if (!await matchServicePath(service, method, value.path)) { sendError(403, 'path-not-allowed'); return; }
    if (stale() || this.services.get(value.serviceId) !== service) { sendError(503, 'policy-changed'); return; }
    if (!await this.allowed(live, service)) { sendError(403, 'forbidden'); return; }
    if (stale() || this.services.get(value.serviceId) !== service) { sendError(503, 'policy-changed'); return; }
    if (this.incoming.has(value.streamId)) { sendError(409, 'duplicate-stream'); return; }
    const state = {
      id: value.streamId, peer: live, service, registration, carrier, method, path: value.path,
      generation: validGeneration(value.generation) ? value.generation : 0,
      headers: filterServiceHeaders(value.headers), closed: false, responseStarted: false,
      handlerStarted: false, bodyEnded: false, bodyQueue: null,
      controller: new AbortController(), responseWindow: new Window(),
    };
    state.bodyQueue = new BoundedQueue(SERVICE_WINDOW, () => {
      if (!state.closed) {
        void this.client.sendService(state.peer, {
          kind: 'credit', streamId: state.id, direction: 'request', chunks: 1,
        }, state.carrier, state.controller.signal).catch(error => this.closeProvider(state, error, false));
      }
    });
    this.incoming.set(state.id, state);
    // Never await outbound backpressure in the serial receive pipeline.
    void this.client.sendService(peer, { kind: 'open-ok', streamId: state.id }, carrier, state.controller.signal)
      .catch(error => this.closeProvider(state, error, true));
  }

  async runHandler(state) {
    const epochs = {
      mesh: this.meshEpoch,
      service: state.registration.epoch,
      peer: this.peerEpochOf(state.peer.peerId),
      carrier: this.carrierEpochOf(state.peer.peerId, state.carrier),
    };
    const stale = () => this.meshEpoch !== epochs.mesh
      || this.serviceRegistrations.get(state.service.id) !== state.registration
      || state.registration.epoch !== epochs.service
      || this.peerEpochOf(state.peer.peerId) !== epochs.peer
      || this.carrierEpochOf(state.peer.peerId, state.carrier) !== epochs.carrier;
    try {
      const live = await this.client.permitted(state.peer.peerId).catch(() => null);
      if (state.closed) return;
      if (!live || live.challenge !== state.peer.challenge) throw problem(403, 'peer-not-authorized');
      if (!await this.allowed(live, state.service)) throw problem(403, 'peer-not-authorized');
      if (state.closed) return;
      if (this.services.get(state.service.id) !== state.service) throw problem(503, 'service-unavailable');
      if (stale()) throw problem(503, 'policy-changed');
      // Final authorization check; no further await before invoking handle().
      if (!await this.allowed(live, state.service)) throw problem(403, 'peer-not-authorized');
      if (state.closed) return;
      if (this.services.get(state.service.id) !== state.service || stale()) throw problem(503, 'policy-changed');
      const result = await state.service.handle({
        method: state.method, path: state.path, headers: state.headers,
        body: state.bodyQueue, signal: state.controller.signal,
      });
      if (state.closed) return;
      if (!result || typeof result !== 'object') throw problem(502, 'invalid-handler-result');
      state.responseStarted = true;
      await this.client.sendService(state.peer, {
        kind: 'response-start', streamId: state.id,
        status: Number.isSafeInteger(result.status) ? result.status : 502,
        headers: filterResponseHeaders(result.headers),
      }, state.carrier, state.controller.signal);
      let index = 0;
      for await (const raw of result.body ?? []) {
        if (state.closed) return;
        const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        for (let off = 0; off < bytes.length; off += SERVICE_CHUNK) {
          await state.responseWindow.acquire(state.controller.signal);
          if (state.closed) return;
          await this.client.sendService(state.peer, {
            kind: 'response', streamId: state.id, index: index++,
            data: bytes.subarray(off, off + SERVICE_CHUNK).toString('base64'),
          }, state.carrier, state.controller.signal);
        }
      }
      if (!state.closed) await this.client.sendService(state.peer, { kind: 'response-end', streamId: state.id }, state.carrier, state.controller.signal);
      this.closeProvider(state, null);
    } catch (error) {
      if (!state.closed) {
        const status = state.responseStarted ? undefined : (Number.isSafeInteger(error.status) ? error.status : 502);
        try {
          await this.client.sendService(state.peer, {
            kind: 'error', streamId: state.id, ...(status ? { status } : {}),
            code: error.code ?? 'upstream-error', message: 'service handler failed',
          }, state.carrier, state.controller.signal);
        } catch {}
      }
      this.closeProvider(state, null);
    }
  }

  closeProvider(state, error, notify = false) {
    if (state.closed) return;
    state.closed = true;
    this.recordFinished('incoming', state);
    const reason = error ?? problem(499, 'cancelled');
    state.controller.abort(reason); // Remove pending frames carrying this stream's signal first.
    if (notify) {
      const status = Number.isSafeInteger(error?.status) ? error.status : 403;
      const code = error?.code ?? 'stream-closed';
      void this.client.sendService(state.peer, {
        kind: 'error', streamId: state.id, status, code, message: 'stream closed by provider',
      }, state.carrier).catch(() => {});
    }
    state.responseWindow.close(reason);
    state.bodyQueue?.fail(reason);
    this.incoming.delete(state.id);
  }

  failDescribes(peerId, error) {
    for (const [id, job] of [...this.describes]) {
      if (job.peerId !== peerId) continue;
      this.describes.delete(id);
      job.reject(error);
    }
  }

  closePeer(peerId, error = problem(503, 'peer-offline'), notify = true) {
    this.peerEpochs.set(peerId, this.peerEpochOf(peerId) + 1);
    this.failDescribes(peerId, error);
    const incoming = [...this.incoming.values()].filter(state => state.peer.peerId === peerId);
    const outgoing = [...this.outgoing.values()].filter(state => state.peer.peerId === peerId);
    for (const state of incoming) this.closeProvider(state, error, false);
    for (const state of outgoing) this.failOutgoing(state, error);
    if (notify) {
      const carriers = new Set(['webrtc', 'relay', ...incoming.map(state => state.carrier), ...outgoing.map(state => state.carrier)]);
      for (const carrier of carriers) {
        this.notifyClosed(incoming.filter(state => state.carrier === carrier), error, null, carrier, this.finishedFloor('incoming', peerId, carrier));
        this.notifyCancelled(outgoing.filter(state => state.carrier === carrier), error, null, carrier, this.finishedFloor('outgoing', peerId, carrier));
      }
    }
    for (const carrier of ['webrtc', 'relay']) {
      this.finishedGenerations.delete(peerId + '|' + carrier + '|incoming');
      this.finishedGenerations.delete(peerId + '|' + carrier + '|outgoing');
    }
  }

  closeCarrier(peerId, carrier, error = problem(503, 'link-closed'), notify = false) {
    this.peerCarrierEpochs.set(peerId + '|' + carrier, this.carrierEpochOf(peerId, carrier) + 1);
    const incoming = [...this.incoming.values()].filter(state => state.peer.peerId === peerId && state.carrier === carrier);
    const outgoing = [...this.outgoing.values()].filter(state => state.peer.peerId === peerId && state.carrier === carrier);
    for (const state of incoming) this.closeProvider(state, error, false);
    for (const state of outgoing) this.failOutgoing(state, error);
    if (notify) {
      // Each direction carries its own generation namespace; never merge them.
      this.notifyClosed(incoming, error, null, carrier, this.finishedFloor('incoming', peerId, carrier));
      this.notifyCancelled(outgoing, error, null, carrier, this.finishedFloor('outgoing', peerId, carrier));
    }
    this.finishedGenerations.delete(peerId + '|' + carrier + '|incoming');
    this.finishedGenerations.delete(peerId + '|' + carrier + '|outgoing');
  }

  closeAll(error = problem(503, 'mesh-offline')) {
    this.meshEpoch++;
    for (const peerId of new Set([...this.outgoing.values(), ...this.incoming.values()].map(s => s.peer.peerId))) {
      this.closePeer(peerId, error, false);
    }
    for (const job of this.describes.values()) job.reject(error);
    this.describes.clear();
    this.finishedGenerations.clear();
  }
}
