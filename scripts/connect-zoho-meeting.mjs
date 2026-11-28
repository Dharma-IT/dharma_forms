import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { readFile, writeFile } from 'node:fs/promises'
import { validateDomain } from '../server/bigin.mjs'

// Use a separate refresh token so Meeting authorization never replaces Bigin access.
const scopes = 'ZohoMeeting.manageOrg.READ,ZohoMeeting.user.READ,ZohoMeeting.meeting.CREATE,ZohoMeeting.meeting.READ,ZohoMeeting.meeting.UPDATE'
if (process.argv.includes('--scopes')) {
  console.log(scopes)
} else {
  const accounts = validateDomain(process.env.BIGIN_ACCOUNTS_URL || 'https://accounts.zoho.com', ['accounts.zoho.com'])
  if (!process.env.BIGIN_CLIENT_ID || !process.env.BIGIN_CLIENT_SECRET) throw new Error('Load the existing Bigin client credentials from .env.')
  console.log(`Generate a Self Client grant for the existing Zoho client with these scopes:\n${scopes}\nThe code and tokens will not be printed.`)
  const prompt = createInterface({ input: stdin, output: stdout })
  let code
  try { code = (await prompt.question('Paste the new Zoho Meeting grant code: ')).trim() } finally { prompt.close() }
  if (!code) throw new Error('A grant code is required.')
  const response = await fetch(`${accounts}/oauth/v2/token`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: process.env.BIGIN_CLIENT_ID, client_secret: process.env.BIGIN_CLIENT_SECRET }),
  })
  const token = await response.json()
  if (!response.ok || !token.access_token || !token.refresh_token) throw new Error('Zoho did not return a usable Meeting grant. Generate a fresh code with offline access.')
  const check = await fetch('https://meeting.zoho.com/api/v2/user.json', {
    headers: { Authorization: `Zoho-oauthtoken ${token.access_token}` }, redirect: 'error', signal: AbortSignal.timeout(20000),
  })
  const user = await check.json()
  if (!check.ok || !user.userDetails?.zsoid) throw new Error('The new grant cannot read the Zoho Meeting organization. Check its scopes and account.')
  if (!/^[A-Za-z0-9._-]+$/.test(token.refresh_token)) throw new Error('Unexpected refresh token format.')
  const file = new URL('../.env', import.meta.url)
  let env = await readFile(file, 'utf8')
  const line = `ZOHO_MEETING_REFRESH_TOKEN=${token.refresh_token}`
  env = /^ZOHO_MEETING_REFRESH_TOKEN=.*$/m.test(env) ? env.replace(/^ZOHO_MEETING_REFRESH_TOKEN=.*$/m, line) : `${env.trimEnd()}\n${line}\n`
  await writeFile(file, env, { mode: 0o600 })
  console.log('Zoho Meeting authorization verified and saved separately in .env. Bigin credentials are unchanged.')
}
