import express from 'express'
import { db } from '../db/index.js'
import {
  requireAuth,
  requirePhoneNumber,
} from '../middleware/auth.js'

const router = express.Router()

router.get('/me', requireAuth, (req, res) => {
  const profile = db
    .prepare('SELECT * FROM profiles WHERE user_id = ?')
    .get(req.user.id)

  if (!profile) {
    return res.json({ exists: false })
  }

  const skills = db
    .prepare('SELECT skill FROM profile_skills WHERE user_id = ?')
    .all(req.user.id)
    .map((row) => row.skill)

  const lookingFor = db
    .prepare('SELECT skill FROM profile_looking_for WHERE user_id = ?')
    .all(req.user.id)
    .map((row) => row.skill)

  res.json({
    exists: true,
    ...profile,
    skills,
    lookingFor,
  })
})

router.put('/me', requireAuth, requirePhoneNumber, (req, res) => {
  const {
    name,
    branch,
    year,
    gender,
    team_size,
    bio,
    avatar,
    working_style,
    skills,
    lookingFor,
  } = req.body

  if (
    !name ||
    !branch ||
    !year ||
    !gender ||
    team_size === undefined ||
    !Array.isArray(skills) ||
    !Array.isArray(lookingFor)
  ) {
    return res.status(400).json({ error: 'Missing required fields' })
  }

  if (skills.length < 2 || skills.length > 4) {
    return res.status(400).json({ error: 'Choose 2–4 strongest skills' })
  }

  if (lookingFor.length < 2 || lookingFor.length > 4) {
    return res.status(400).json({ error: 'Choose 2–4 skills you are looking for' })
  }

  const validGenders = ['Women', 'Men', 'Non-binary', 'Prefer not to say']
  if (!validGenders.includes(gender)) {
    return res.status(400).json({ error: 'Invalid gender' })
  }

  const upsertProfile = db.prepare(`
    INSERT INTO profiles (
      user_id, name, branch, year, gender, team_size, bio,
      avatar, working_style, profile_complete, matching_status
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active')
    ON CONFLICT(user_id) DO UPDATE SET
      name=excluded.name,
      branch=excluded.branch,
      year=excluded.year,
      gender=excluded.gender,
      team_size=excluded.team_size,
      bio=excluded.bio,
      avatar=excluded.avatar,
      working_style=excluded.working_style,
      profile_complete=1,
      updated_at=CURRENT_TIMESTAMP
  `)

  db.transaction(() => {
    upsertProfile.run(
      req.user.id,
      name.trim(),
      branch.trim(),
      year.trim(),
      gender,
      Number(team_size),
      bio?.trim() || '',
      avatar || '',
      working_style?.trim() || ''
    )

    db.prepare('DELETE FROM profile_skills WHERE user_id = ?').run(req.user.id)
    const insertSkill = db.prepare(
      'INSERT INTO profile_skills (user_id, skill) VALUES (?, ?)'
    )
    for (const skill of skills) {
      insertSkill.run(req.user.id, String(skill).trim())
    }

    db.prepare('DELETE FROM profile_looking_for WHERE user_id = ?').run(req.user.id)
    const insertLooking = db.prepare(
      'INSERT INTO profile_looking_for (user_id, skill) VALUES (?, ?)'
    )
    for (const skill of lookingFor) {
      insertLooking.run(req.user.id, String(skill).trim())
    }
  })()

  res.json({ success: true, matching_status: 'active' })
})

router.patch('/matching-status', requireAuth, (req, res) => {
  const { status } = req.body

  if (!['active', 'paused', 'team_found'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' })
  }

  const profile = db
    .prepare('SELECT profile_complete FROM profiles WHERE user_id = ?')
    .get(req.user.id)

  if (!profile?.profile_complete) {
    return res.status(403).json({ error: 'Complete your profile first' })
  }

  db.transaction(() => {
    db.prepare(
      'UPDATE profiles SET matching_status = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?'
    ).run(status, req.user.id)

    if (status !== 'active') {
      db.prepare(
        `UPDATE team_requests
         SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
         WHERE (sender_id = ? OR receiver_id = ?) AND status = 'pending'`
      ).run(req.user.id, req.user.id)
    }
  })()

  res.json({ success: true })
})

export default router
