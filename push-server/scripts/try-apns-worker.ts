// A Worker for one question (../try-apns.mjs): does `fetch` of a Worker speak HTTP/2 to Apple? It sends one request without a key and
// tells what came back. It reads nothing of its own request and holds no secret, so its address may be open for the minute it lives.

export default {
  async fetch(): Promise<Response> {
    try {
      const response = await fetch(`https://api.sandbox.push.apple.com/3/device/${'0'.repeat(64)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'apns-topic': 'com.example.app', 'apns-push-type': 'alert' },
        body: JSON.stringify({ aps: { alert: 'a trial' } }),
        signal: AbortSignal.timeout(10_000),
      })
      const reason = /"reason" *: *"(\w{1,60})"/.exec(await response.text())?.[1]
      return Response.json({ status: response.status, reason })
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.name : 'not an Error' })
    }
  },
}
