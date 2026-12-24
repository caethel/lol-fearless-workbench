interface Env {
  APP_PASSWORD: string
  ASSETS: {
    fetch(request: Request): Promise<Response>
  }
}

const SESSION_MAX_AGE = 604800
const encoder = new TextEncoder()

function htmlResponse(error = false): Response {
  return new Response(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>LoL Fearless Workbench</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, ui-sans-serif, system-ui, sans-serif; background: #080d16; color: #e7edf5; }
    * { box-sizing: border-box; }
    body { min-height: 100vh; margin: 0; display: grid; place-items: center; padding: 24px; background: radial-gradient(ellipse at 50% 20%, #142235 0, #080d16 65%); }
    main { width: min(100%, 400px); padding: 32px; border: 1px solid #29384b; border-radius: 18px; background: #101925; box-shadow: 0 24px 70px #0008; }
    h1 { margin: 0 0 8px; font-size: 22px; letter-spacing: -.02em; }
    p { margin: 0 0 22px; color: #9eacbd; font-size: 14px; line-height: 1.5; }
    label { display: block; margin-bottom: 8px; color: #c5d0dc; font-size: 13px; }
    input, button { width: 100%; min-height: 46px; border-radius: 10px; font: inherit; font-size: 15px; }
    input { padding: 0 13px; border: 1px solid #39495d; outline: none; background: #0a111b; color: #f1f5f9; }
    input:focus { border-color: #64b5d2; box-shadow: 0 0 0 3px #64b5d233; }
    button { margin-top: 14px; border: 0; background: #67c3dc; color: #08111a; font-weight: 700; cursor: pointer; }
    button:hover { background: #83d2e7; }
    .error { margin: -8px 0 16px; color: #d7a8a8; font-size: 13px; }
  </style>
</head>
<body>
  <main>
    <h1>LoL Fearless Workbench</h1>
    <p>Enter the access password to continue.</p>
    ${error ? '<p class="error" role="alert">Incorrect password</p>' : ''}
    <form action="/__auth" method="post">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
      <button type="submit">Unlock</button>
    </form>
  </main>
</body>
</html>`, {
    status: 401,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function unauthorized(): Response {
  return new Response(JSON.stringify({ error: 'Unauthorized' }), {
    status: 401,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  const length = Math.max(left.length, right.length)
  let difference = left.length ^ right.length

  for (let index = 0; index < length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0)
  }

  return difference === 0
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlDecode(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) return null
  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
    const decoded = atob(base64 + '='.repeat((4 - base64.length % 4) % 4))
    return Uint8Array.from(decoded, (character) => character.charCodeAt(0))
  } catch {
    return null
  }
}

async function signSession(issuedAt: number, password: string): Promise<string> {
  const payload = String(issuedAt)
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`wb_auth.${payload}`))
  return `${payload}.${base64UrlEncode(new Uint8Array(signature))}`
}

async function validSession(request: Request, password: string): Promise<boolean> {
  const cookie = request.headers.get('Cookie')
  const token = cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith('wb_auth='))?.slice('wb_auth='.length)
  const match = token?.match(/^(\d{1,12})\.([A-Za-z0-9_-]{43})$/)
  if (!match) return false

  const issuedAt = Number(match[1])
  const now = Math.floor(Date.now() / 1000)
  if (!Number.isSafeInteger(issuedAt) || issuedAt > now || now - issuedAt > SESSION_MAX_AGE) return false

  const supplied = base64UrlDecode(match[2])
  if (!supplied) return false
  const expectedToken = await signSession(issuedAt, password)
  const expected = base64UrlDecode(expectedToken.split('.')[1])
  return expected !== null && constantTimeEqual(supplied, expected)
}

async function submittedPassword(request: Request): Promise<string | null> {
  const contentType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
  try {
    if (contentType === 'application/x-www-form-urlencoded') {
      return new URLSearchParams(await request.text()).get('password')
    }
    if (contentType === 'application/json') {
      const body: unknown = await request.json()
      if (typeof body === 'object' && body !== null && 'password' in body && typeof body.password === 'string') {
        return body.password
      }
    }
  } catch {
    return null
  }
  return null
}

function isHtmlNavigation(request: Request): boolean {
  return request.headers.get('Accept')?.toLowerCase().includes('text/html') === true
    || request.headers.get('Sec-Fetch-Mode') === 'navigate'
    || request.headers.get('Sec-Fetch-Dest') === 'document'
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.APP_PASSWORD) {
      return new Response('Service Unavailable', { status: 503 })
    }

    const url = new URL(request.url)
    if (request.method === 'POST' && url.pathname === '/__auth') {
      const suppliedPassword = await submittedPassword(request)
      if (suppliedPassword === null || !constantTimeEqual(encoder.encode(suppliedPassword), encoder.encode(env.APP_PASSWORD))) {
        return htmlResponse(true)
      }

      const token = await signSession(Math.floor(Date.now() / 1000), env.APP_PASSWORD)
      return new Response(null, {
        status: 303,
        headers: {
          'Cache-Control': 'no-store',
          'Location': '/',
          'Set-Cookie': `wb_auth=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}`,
        },
      })
    }

    if (!await validSession(request, env.APP_PASSWORD)) {
      return isHtmlNavigation(request) ? htmlResponse() : unauthorized()
    }
    return env.ASSETS.fetch(request)
  },
}