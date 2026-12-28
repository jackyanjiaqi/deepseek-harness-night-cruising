// Remote model metadata comes from the provider's safe /dsh/models path.
export async function fetchRemoteModels(phone, peerId, serviceId = 'omlx', { signal } = {}) {
  const stream = await phone.open(peerId, serviceId, { method: 'GET', path: '/dsh/models', signal })
  const chunks = []
  try {
    for await (const chunk of stream.body) chunks.push(Buffer.from(chunk))
  } catch (error) {
    if (stream.status >= 400) {
      throw Object.assign(new Error('models-unavailable'), { status: stream.status, code: 'models-unavailable' })
    }
    throw error
  }
  if (stream.status !== 200) {
    throw Object.assign(new Error('models-unavailable'), { status: stream.status, code: 'models-unavailable' })
  }
  let parsed
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {
    throw Object.assign(new Error('models-invalid'), { status: 502, code: 'models-invalid' })
  }
  if (!Array.isArray(parsed?.models)) {
    throw Object.assign(new Error('models-invalid'), { status: 502, code: 'models-invalid' })
  }
  return parsed.models.filter(model => model && typeof model.id === 'string' && model.id)
}
