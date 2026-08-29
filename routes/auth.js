import express from 'express'
import { OAuth2Client } from 'google-auth-library'
import { parsePhoneNumberWithError } from 'libphonenumber-js'
import { db } from '../db/index.js'
import { config } from '../config/index.js'
import { syncAdminRole, requireAuth } from '../middleware/auth.js'

const router = express.Router()
const client = new OAuth2Client(config.googleClientId)

async function buildUserPayload(user) {
  const { rows } = await db.query('SELECT profile_complete, matching_status FROM profiles WHERE user_id = $1', [user.id])
  const profile = rows[0]

  return {
    id: user.id,
    email: user.email,
    hasPhoneNumber: Boolean(user.phone_number),
    role: syncAdminRole(user.email),
    profile_complete: profile ? profile.profile_complete : false,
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

    const { rows: userRows } = await db.query('SELECT * FROM users WHERE google_sub = $1', [googleSub])
    let user = userRows[0]

    if (!user) {
      const { rows: insertedRows } = await db.query(
        `INSERT INTO users (google_sub, email, email_verified, role)
         VALUES ($1, $2, true, $3) RETURNING *`,
        [googleSub, email, role]
      )
      user = insertedRows[0]
    } else {
      if (user.email !== email || user.role !== role) {
        const { rows: updatedRows } = await db.query(
          'UPDATE users SET email = $1, role = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3 RETURNING *',
          [email, role, user.id]
        )
        user = updatedRows[0]
      }
    }

    req.session.userId = user.id

    res.json({ user: await buildUserPayload(user) })
  } catch (error) {
    console.error('Google auth error:', error)
    res.status(401).json({ error: 'Authentication failed' })
  }
})

router.post('/phone', requireAuth, async (req, res) => {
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
      return res.status(400).json({ error: 'Invalid phone number for the selected country' })
    }

    const { rows: existingRows } = await db.query('SELECT id FROM users WHERE phone_number = $1 AND id != $2', [normalizedPhone, req.user.id])
    if (existingRows.length > 0) {
      return res.status(409).json({ error: 'Phone number already registered' })
    }

    const { rows: updatedRows } = await db.query(
      'UPDATE users SET phone_number = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *',
      [normalizedPhone, req.user.id]
    )
    const updated = updatedRows[0]

    res.json({
      success: true,
      normalizedPhone,
      user: await buildUserPayload(updated),
    })
  } catch (error) {
    console.error('Phone update error:', error)
    res.status(500).json({ error: 'Failed to update phone number' })
  }
})

router.get('/me', async (req, res) => {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Not authenticated' })
  }

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [req.session.userId])
  const user = rows[0]

  if (!user) {
    return res.status(401).json({ error: 'User not found' })
  }

  res.json({ user: await buildUserPayload(user) })
})

router.post('/logout', (req, res) => {
  if (!req.session) return res.json({ success: true })

  req.session.destroy(() => {
    res.json({ success: true })
  })
})

export default router
