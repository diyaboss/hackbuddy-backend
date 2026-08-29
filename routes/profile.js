import express from 'express'
import { db } from '../db/index.js'
import {
  requireAuth,
  requirePhoneNumber,
} from '../middleware/auth.js'

const router = express.Router()

router.get('/me', requireAuth, async (req, res) => {
  try {
    const { rows: profileRows } = await db.query('SELECT * FROM profiles WHERE user_id = $1', [req.user.id])
    const profile = profileRows[0]

    if (!profile) {
      return res.json({ exists: false })
    }

    const { rows: skillRows } = await db.query('SELECT skill FROM profile_skills WHERE user_id = $1', [req.user.id])
    const skills = skillRows.map((row) => row.skill)

    const { rows: lookingRows } = await db.query('SELECT skill FROM profile_looking_for WHERE user_id = $1', [req.user.id])
    const lookingFor = lookingRows.map((row) => row.skill)

    res.json({
      exists: true,
      ...profile,
      skills,
      lookingFor,
    })
  } catch (err) {
    console.error('Profile fetch error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

router.put('/me', requireAuth, requirePhoneNumber, async (req, res) => {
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

  const client = await db.getClient()
  try {
    await client.query('BEGIN')

    await client.query(`
      INSERT INTO profiles (
        user_id, name, branch, year, gender, team_size, bio,
        avatar, working_style, profile_complete, matching_status
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, 'active')
      ON CONFLICT(user_id) DO UPDATE SET
        name=EXCLUDED.name,
        branch=EXCLUDED.branch,
        year=EXCLUDED.year,
        gender=EXCLUDED.gender,
        team_size=EXCLUDED.team_size,
        bio=EXCLUDED.bio,
        avatar=EXCLUDED.avatar,
        working_style=EXCLUDED.working_style,
        profile_complete=true,
        updated_at=CURRENT_TIMESTAMP
    `, [
      req.user.id,
      name.trim(),
      branch.trim(),
      year.trim(),
      gender,
      Number(team_size),
      bio?.trim() || '',
      avatar || '',
      working_style?.trim() || ''
    ])

    await client.query('DELETE FROM profile_skills WHERE user_id = $1', [req.user.id])
    for (const skill of skills) {
      await client.query('INSERT INTO profile_skills (user_id, skill) VALUES ($1, $2)', [req.user.id, String(skill).trim()])
    }

    await client.query('DELETE FROM profile_looking_for WHERE user_id = $1', [req.user.id])
    for (const skill of lookingFor) {
      await client.query('INSERT INTO profile_looking_for (user_id, skill) VALUES ($1, $2)', [req.user.id, String(skill).trim()])
    }

    await client.query('COMMIT')
    res.json({ success: true, matching_status: 'active' })
  } catch (err) {
    await client.query('ROLLBACK')
    console.error('Profile save error:', err)
    res.status(500).json({ error: 'Internal server error' })
  } finally {
    client.release()
  }
})

router.patch('/matching-status', requireAuth, async (req, res) => {
  const { status } = req.body

  if (!['active', 'paused', 'team_found'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' })
  }

  try {
    const { rows: profileRows } = await db.query('SELECT profile_complete FROM profiles WHERE user_id = $1', [req.user.id])
    const profile = profileRows[0]

    if (!profile?.profile_complete) {
      return res.status(403).json({ error: 'Complete your profile first' })
    }

    const client = await db.getClient()
    try {
      await client.query('BEGIN')

      await client.query(
        'UPDATE profiles SET matching_status = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2',
        [status, req.user.id]
      )

      if (status !== 'active') {
        await client.query(
          `UPDATE team_requests
           SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
           WHERE (sender_id = $1 OR receiver_id = $2) AND status = 'pending'`,
          [req.user.id, req.user.id]
        )
      }

      await client.query('COMMIT')
      res.json({ success: true })
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    } finally {
      client.release()
    }
  } catch (err) {
    console.error('Matching status update error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
