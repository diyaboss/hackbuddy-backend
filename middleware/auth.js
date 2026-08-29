import { db } from '../db/index.js'
import fs from 'fs'
import path from 'path'
import { config } from '../config/index.js'

export const requireAuth = async (req, res, next) => {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Unauthorized' })
  }

  try {
    const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [req.session.userId])
    const user = rows[0]
    if (!user) {
      return res.status(401).json({ error: 'User not found' })
    }

    req.user = user
    next()
  } catch (err) {
    next(err)
  }
}

export const requirePhoneNumber = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' })
  if (!req.user.phone_number) {
    return res.status(403).json({ error: 'Phone number required' })
  }
  next()
}

export const requireProfileComplete = async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' })

  try {
    const { rows } = await db.query('SELECT profile_complete FROM profiles WHERE user_id = $1', [req.user.id])
    const profile = rows[0]

    if (!profile || !profile.profile_complete) {
      return res.status(403).json({ error: 'Profile completion required' })
    }

    next()
  } catch (err) {
    next(err)
  }
}

export const requireAdmin = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' })

  const role = syncAdminRole(req.user.email)
  if (role !== 'admin' && role !== 'superadmin') {
    return res.status(403).json({ error: 'Admin access required' })
  }

  next()
}

export const requireSuperAdmin = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' })

  const role = syncAdminRole(req.user.email)
  if (role !== 'superadmin') {
    return res.status(403).json({ error: 'Superadmin access required' })
  }

  next()
}

export const syncAdminRole = (email) => {
  try {
    const adminConfigPath = path.resolve(process.cwd(), config.adminConfigPath)

    if (fs.existsSync(adminConfigPath)) {
      const adminData = JSON.parse(fs.readFileSync(adminConfigPath, 'utf8'))
      const admins = Array.isArray(adminData.admins) ? adminData.admins : []
      const admin = admins.find(
        (entry) =>
          typeof entry.email === 'string' &&
          entry.email.toLowerCase() === email.toLowerCase()
      )

      if (admin && (admin.role === 'admin' || admin.role === 'superadmin')) {
        return admin.role
      }
    }
  } catch (err) {
    console.error('Failed to load admin authorization configuration')
  }

  return 'user'
}
