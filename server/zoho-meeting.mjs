import { validateDomain } from './bigin.mjs'

let cached
export async function meetingToken() {
  if (cached && cached.expiresAt > Date.now() + 60000) return cached.accessToken
  if (!process.env.ZOHO_MEETING_REFRESH_TOKEN) throw new Error('Zoho Meeting authorization is not configured.')
  const accounts = validateDomain(process.env.BIGIN_ACCOUNTS_URL || 'https://accounts.zoho.com', ['accounts.zoho.com'])
  const response = await fetch(`${accounts}/oauth/v2/token`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: process.env.ZOHO_MEETING_REFRESH_TOKEN, client_id: process.env.BIGIN_CLIENT_ID, client_secret: process.env.BIGIN_CLIENT_SECRET }),
  })
  const token = await response.json()
  if (!response.ok || !token.access_token) throw new Error('Zoho Meeting authorization could not be refreshed.')
  cached = { accessToken: token.access_token, expiresAt: Date.now() + Number(token.expires_in || 3600) * 1000 }
  return cached.accessToken
}

export async function meetingRequest(path, method = 'GET', body) {
  if (!/^\/(?:user\.json|\d+\/(?:user(?:\/\d+)?|sessions(?:\/\d+)?\.json))(?:\?[^#]*)?$/.test(path)) throw new Error('Invalid Zoho Meeting API path.')
  const response = await fetch(`https://meeting.zoho.com/api/v2${path}`, {
    method, redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { Authorization: `Zoho-oauthtoken ${await meetingToken()}`, ...(body ? { 'Content-Type': 'application/json;charset=UTF-8' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const result = await response.json()
  if (!response.ok || result.error) {
    const error = new Error(`Zoho Meeting rejected the request (${result.error?.code || response.status}: ${result.error?.message || 'unknown error'}).`)
    error.definitiveRejection = response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)
    error.providerCode = result.error?.code
    throw error
  }
  return result
}

export function meetingStartTime(value) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid meeting start time.')
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).formatToParts(date)
  const part = type => parts.find(p => p.type === type).value
  return `${part('month')} ${part('day')}, ${part('year')} ${part('hour')}:${part('minute')} ${part('dayPeriod')}`
}

export function publicMeetingLink(value) {
  const link = new URL(value)
  if (link.protocol !== 'https:' || link.hostname !== 'meeting.zoho.com' || link.pathname !== '/join' || !link.searchParams.get('key') || link.username || link.password) throw new Error('Zoho returned an invalid participant join link.')
  return link.href
}
