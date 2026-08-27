import express from 'express'
import { OAuth2Client } from 'google-auth-library'
import { parsePhoneNumberWithError } from 'libphonenumber-js'
import { db } from '../db/index.js'
import { config } from '../config/index.js'
import { syncAdminRole, requireAuth } from '../middleware/auth.js'

const router = express.Router()
const client = new OAuth2Client(config.googleClientId)

function buildUserPayload(user) {
  const profile = db
    .prepare('SELECT profile_complete, matching_status FROM profiles WHERE user_id = ?')
    .get(user.id)

  return {
    id: user.id,
    email: user.email,
    hasPhoneNumber: Boolean(user.phone_number),
    role: syncAdminRole(user.email),
    profile_complete: profile ? profile.profile_complete === 1 : false,
    matching_status: profile ? profile.matching_status : null,
  }
}

router.post('/google', async (req, res) => {
  try {
    const { credential } = req.body
    if (!credential) {
      return res.status(400).json({ error: 'Missing credential' })
    }

    const ticket = await client.verifyIdToken({
      idToken: credential,
      audience: config.googleClientId,
    })
    const payload = ticket.getPayload()

    if (!payload?.email || !payload.email_verified) {
      return res.status(403).json({ error: 'Google email is not verified' })
    }

    const email = payload.email.toLowerCase()

    if (config.emailAccessMode === 'domain') {
      const domain = email.split('@')[1]
      if (domain !== config.allowedEmailDomain) {
        return res.status(403).json({ error: 'Email domain not allowed' })
      }
    }

    const googleSub = payload.sub
    const role = syncAdminRole(email)

    let user = db.prepare('SELECT * FROM users WHERE google_sub = ?').get(googleSub)

    if (!user) {
      const info = db
        .prepare(
          `INSERT INTO users (google_sub, email, email_verified, role)
           VALUES (?, ?, 1, ?)`
        )
        .run(googleSub, email, role)

      user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid)
    } else {
      if (user.email !== email || user.role !== role) {
        db.prepare(
          'UPDATE users SET email = ?, role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
        ).run(email, role, user.id)

        user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)
      }
    }

    req.session.userId = user.id

    res.json({ user: buildUserPayload(user) })
  } catch (error) {
    console.error('Google auth error:', error)
    res.status(401).json({ error: 'Authentication failed' })
  }
})

router.post('/phone', requireAuth, (req, res) => {
  try {
    const { phoneNumber, country } = req.body

    if (!phoneNumber || typeof phoneNumber !== 'string') {
      return res.status(400).json({ error: 'Phone number required' })
    }

    let normalizedPhone
    try {
      const parsed = parsePhoneNumberWithError(phoneNumber, country || 'IN')
      if (!parsed.isValid()) throw new Error('Invalid phone')
      normalizedPhone = parsed.format('E.164')
    } catch {
      return res
        .status(400)
        .json({ error: 'Invalid phone number for the selected country' })
    }

    const existing = db
      .prepare('SELECT id FROM users WHERE phone_number = ? AND id != ?')
      .get(normalizedPhone, req.user.id)

    if (existing) {
      return res.status(409).json({ error: 'Phone number already registered' })
    }

    db.prepare(
      'UPDATE users SET phone_number = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(normalizedPhone, req.user.id)

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)

    res.json({
      success: true,
      normalizedPhone,
      user: buildUserPayload(updated),
    })
  } catch (error) {
    console.error('Phone update error:', error)
    res.status(500).json({ error: 'Failed to update phone number' })
  }
})

router.get('/me', (req, res) => {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Not authenticated' })
  }

  const user = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(req.session.userId)

  if (!user) {
    return res.status(401).json({ error: 'User not found' })
  }

  res.json({ user: buildUserPayload(user) })
})

router.post('/logout', (req, res) => {
  if (!req.session) return res.json({ success: true })

  req.session.destroy(() => {
    res.json({ success: true })
  })
})

export default router
