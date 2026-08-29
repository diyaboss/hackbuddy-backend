import express from 'express';
import { db } from '../db/index.js';
import { requireAdmin, requireSuperAdmin } from '../middleware/auth.js';

const router = express.Router();

router.use(requireAdmin);

router.get('/overview', async (req, res) => {
  try {
    const { rows: tUsers } = await db.query("SELECT COUNT(*) as count FROM users WHERE role = 'user'");
    const { rows: aMatching } = await db.query("SELECT COUNT(*) as count FROM profiles JOIN users ON profiles.user_id = users.id WHERE matching_status = 'active' AND role = 'user'");
    const { rows: tFound } = await db.query("SELECT COUNT(*) as count FROM profiles JOIN users ON profiles.user_id = users.id WHERE matching_status = 'team_found' AND role = 'user'");
    const { rows: pUsers } = await db.query("SELECT COUNT(*) as count FROM profiles JOIN users ON profiles.user_id = users.id WHERE matching_status = 'paused' AND role = 'user'");
    
    const { rows: pRequests } = await db.query("SELECT COUNT(*) as count FROM team_requests WHERE status = 'pending'");
    const { rows: mCount } = await db.query("SELECT COUNT(*) as count FROM matches");

    res.json({
      totalUsers: parseInt(tUsers[0].count, 10),
      activeMatching: parseInt(aMatching[0].count, 10),
      teamFound: parseInt(tFound[0].count, 10),
      paused: parseInt(pUsers[0].count, 10),
      pendingRequests: parseInt(pRequests[0].count, 10),
      matchesCount: parseInt(mCount[0].count, 10)
    });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/users', async (req, res) => {
  try {
    const { rows: users } = await db.query(`
      SELECT u.id, u.email, u.created_at, p.name, p.branch, p.year, p.gender, p.team_size, p.matching_status
      FROM users u
      LEFT JOIN profiles p ON u.id = p.user_id
      WHERE u.role = 'user'
      ORDER BY u.created_at DESC
    `);
    
    const enriched = [];
    for (const u of users) {
      let skills = [];
      let lookingFor = [];
      if (u.name) {
        const { rows: skillRows } = await db.query('SELECT skill FROM profile_skills WHERE user_id = $1', [u.id]);
        skills = skillRows.map(s => s.skill);
        const { rows: lookingRows } = await db.query('SELECT skill FROM profile_looking_for WHERE user_id = $1', [u.id]);
        lookingFor = lookingRows.map(s => s.skill);
      }
      enriched.push({
        ...u,
        skills,
        lookingFor
      });
    }

    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/matching-users', async (req, res) => {
  try {
    const { rows: users } = await db.query(`
      SELECT u.id, u.email, u.created_at, p.name, p.branch, p.year, p.gender, p.team_size, p.matching_status
      FROM users u
      JOIN profiles p ON u.id = p.user_id
      WHERE u.role = 'user' AND p.matching_status = 'active'
      ORDER BY u.created_at DESC
    `);
    
    const enriched = [];
    for (const u of users) {
      const { rows: skillRows } = await db.query('SELECT skill FROM profile_skills WHERE user_id = $1', [u.id]);
      const skills = skillRows.map(s => s.skill);
      const { rows: lookingRows } = await db.query('SELECT skill FROM profile_looking_for WHERE user_id = $1', [u.id]);
      const lookingFor = lookingRows.map(s => s.skill);
      
      enriched.push({
        ...u,
        skills,
        lookingFor
      });
    }

    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/users/:id', requireSuperAdmin, async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  if (targetId === req.user.id) {
    return res.status(400).json({ error: 'Cannot delete yourself' });
  }

  try {
    const { rows } = await db.query('SELECT role FROM users WHERE id = $1', [targetId]);
    const targetUser = rows[0];
    if (!targetUser) return res.status(404).json({ error: 'User not found' });
    
    if (targetUser.role === 'superadmin' || targetUser.role === 'admin') {
      return res.status(403).json({ error: 'Cannot delete admin users via this endpoint' });
    }

    await db.query('DELETE FROM users WHERE id = $1', [targetId]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
