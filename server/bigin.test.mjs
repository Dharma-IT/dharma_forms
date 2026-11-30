import test from 'node:test'
import assert from 'node:assert/strict'
import { biginRequest } from './submissions.mjs'

test('CRM requests refresh rejected tokens once and do not retry ambiguous writes', async () => {
  const originalFetch = globalThis.fetch
  const keys = ['BIGIN_CLIENT_ID', 'BIGIN_CLIENT_SECRET', 'BIGIN_REFRESH_TOKEN', 'BIGIN_ACCOUNTS_URL']
  const originalEnv = keys.map(key => process.env[key])
  for (const key of keys) process.env[key] = key === 'BIGIN_ACCOUNTS_URL' ? 'https://accounts.zoho.com' : 'test'
  let tokens = 0
  const calls = []
  let statuses = [401, 200]
  globalThis.fetch = async (url, options) => {
    if (url.includes('/oauth/v2/token')) {
      tokens++
      return Response.json({ access_token: `token-${tokens}`, api_domain: 'https://www.zohoapis.com', expires_in: 3600 })
    }
    calls.push(options)
    const status = statuses.shift()
    assert.ok(status, 'unexpected CRM retry')
    return Response.json(status === 200 ? { data: [{ code: 'SUCCESS' }] } : { code: status === 401 ? 'INVALID_TOKEN' : 'SERVER_ERROR' }, { status })
  }
  try {
    await biginRequest('Contacts', 'POST', { data: [{ Last_Name: 'Test' }] })
    assert.equal(tokens, 2)
    assert.equal(calls.length, 2)
    assert.equal(calls[0].body, calls[1].body)
    assert.equal(calls[1].headers.Authorization, 'Zoho-oauthtoken token-2')
    statuses = [401, 401]
    await assert.rejects(biginRequest('Contacts'), /INVALID_TOKEN/)
    assert.equal(calls.length, 4)
    statuses = [500]
    await assert.rejects(biginRequest('Contacts', 'POST', { data: [] }), /SERVER_ERROR/)
    assert.equal(calls.length, 5)
  } finally {
    globalThis.fetch = originalFetch
    keys.forEach((key, index) => {
      if (originalEnv[index] === undefined) delete process.env[key]
      else process.env[key] = originalEnv[index]
    })
  }
})
