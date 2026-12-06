import 'dotenv/config'
import express from 'express'
import crypto from 'crypto'
import path from 'path'
import { getPullRequestDiff, postReview } from './github'
import { parseDiff } from './parser'
import { reviewDiff } from './reviewer'
import { WebhookPayload } from './types'

const app = express()
const PORT = process.env.PORT || 3000

app.use(express.static(path.join(__dirname, '..', 'public')))
app.use('/api', express.json({ limit: '1mb' }))

app.get('/health', (req, res) => {
  res.json({ status: 'ok', message: 'AI code reviewer is running' })
})

// simple in-memory rate limit so a public demo can't burn the Groq quota
const hits = new Map<string, number[]>()
function rateLimit(req: express.Request, res: express.Response, next: express.NextFunction) {
  const key = req.ip || 'unknown'
  const now = Date.now()
  const recent = (hits.get(key) || []).filter(t => now - t < 60_000)
  if (recent.length >= 5) {
    return res.status(429).json({ error: 'Too many requests, try again in a minute' })
  }
  recent.push(now)
  hits.set(key, recent)
  next()
}

// used by the web UI: accepts { diff } or { prUrl }
app.post('/api/review', rateLimit, async (req, res) => {
  try {
    let rawDiff: string = req.body?.diff || ''

    if (!rawDiff && req.body?.prUrl) {
      const match = String(req.body.prUrl).match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/)
      if (!match) return res.status(400).json({ error: 'Invalid PR URL' })
      rawDiff = await getPullRequestDiff(match[1], match[2], parseInt(match[3]))
    }

    if (!rawDiff.trim()) {
      return res.status(400).json({ error: 'Provide a diff or a PR URL' })
    }

    const parsed = parseDiff(rawDiff)
    const review = await reviewDiff(parsed)
    res.json({ ...review, files: parsed.map(f => f.path) })
  } catch (error: any) {
    console.error('api review failed:', error)
    res.status(500).json({ error: error?.message || 'Review failed' })
  }
})

app.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const signature = req.headers['x-hub-signature-256'] as string
  const isValid = verifySignature(req.body, signature)

  if (!isValid) {
    console.log('invalid signature')
    return res.status(401).json({ error: 'invalid signature' })
  }

  const payload: WebhookPayload = JSON.parse(req.body.toString())

  if (!['opened', 'synchronize', 'reopened'].includes(payload.action)) {
    return res.status(200).json({ message: 'ignored' })
  }

  // respond immediately so GitHub doesn't timeout
  res.status(200).json({ message: 'review started' })

  // process asynchronously after responding
  const { owner: { login: owner }, name: repo } = payload.repository
  const { number, head } = payload.pull_request

  console.log(`starting review for PR #${number} in ${owner}/${repo}`)

  try {
    const rawDiff = await getPullRequestDiff(owner, repo, number)
    console.log('diff fetched')

    const parsedDiff = parseDiff(rawDiff)
    console.log(`parsed ${parsedDiff.length} files`)

    const review = await reviewDiff(parsedDiff)
    console.log('review generated')

    await postReview(owner, repo, number, head.sha, review)
    console.log(`review posted for PR #${number}`)
  } catch (error) {
    console.error('review failed:', error)
  }
})

function verifySignature(body: Buffer, signature: string): boolean {
  if (!signature) return false
  const secret = process.env.GITHUB_WEBHOOK_SECRET || ''
  const expected = 'sha256=' + crypto
    .createHmac('sha256', secret)
    .update(body)
    .digest('hex')
  const a = Buffer.from(signature)
  const b = Buffer.from(expected)
  // timingSafeEqual throws if lengths differ
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

app.listen(PORT, () => {
  console.log(`server running on port ${PORT}`)
})