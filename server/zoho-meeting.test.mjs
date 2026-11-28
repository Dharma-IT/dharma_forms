import test from 'node:test'
import assert from 'node:assert/strict'
import { meetingRequest, meetingStartTime, publicMeetingLink } from './zoho-meeting.mjs'

test('meeting start times use New York dates across winter and summer', () => {
  assert.equal(meetingStartTime('2026-11-27T19:00:00Z'), 'Nov 27, 2026 02:00 PM')
  assert.equal(meetingStartTime('2027-07-01T14:40:00Z'), 'Jul 01, 2027 10:40 AM')
  assert.throws(() => meetingStartTime('invalid'), /Invalid meeting start/)
})

test('only genuine participant join links are attached to Events', () => {
  assert.equal(publicMeetingLink('https://meeting.zoho.com/join?key=123456789'), 'https://meeting.zoho.com/join?key=123456789')
  for (const value of ['http://meeting.zoho.com/join?key=123', 'https://example.com/join?key=123', 'https://meeting.zoho.com/meeting-start?key=123', 'https://meeting.zoho.com/join', 'https://user:password@meeting.zoho.com/join?key=123']) assert.throws(() => publicMeetingLink(value))
})

test('Meeting API uses a separate token and sends the documented JSON session body', async () => {
  const originalFetch = globalThis.fetch
  const previous = Object.fromEntries(['ZOHO_MEETING_REFRESH_TOKEN', 'BIGIN_CLIENT_ID', 'BIGIN_CLIENT_SECRET', 'BIGIN_ACCOUNTS_URL'].map(key => [key, process.env[key]]))
  Object.assign(process.env, { ZOHO_MEETING_REFRESH_TOKEN: 'test-refresh', BIGIN_CLIENT_ID: 'test-client', BIGIN_CLIENT_SECRET: 'test-secret', BIGIN_ACCOUNTS_URL: 'https://accounts.zoho.com' })
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options })
    if (String(url).endsWith('/oauth/v2/token')) return { ok: true, json: async () => ({ access_token: 'test-access', expires_in: 3600 }) }
    return { ok: true, json: async () => ({ session: { meetingKey: 123, joinLink: 'https://meeting.zoho.com/join?key=123' } }) }
  }
  try {
    const payload = { session: { topic: 'Appointment', presenter: 123, participants: [] } }
    await meetingRequest('/456/sessions.json', 'POST', payload)
    assert.equal(calls.length, 2)
    assert.equal(calls[0].options.body.get('refresh_token'), 'test-refresh')
    assert.deepEqual(JSON.parse(calls[1].options.body), payload)
    assert.equal(calls[1].options.headers['Content-Type'], 'application/json;charset=UTF-8')
    assert.equal(calls[1].options.redirect, 'error')
    await assert.rejects(meetingRequest('/../other-service'), /Invalid Zoho Meeting API path/)
    assert.equal(calls.length, 2)
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
  }
})
