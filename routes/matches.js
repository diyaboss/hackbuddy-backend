import express from 'express';
import { db } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

// Middleware to ensure user is part of the match
const requireMatchMembership = async (req, res, next) => {
  const matchId = req.params.matchId;
  try {
    const { rows } = await db.query('SELECT * FROM matches WHERE id = $1', [matchId]);
    const match = rows[0];
    if (!match) return res.status(404).json({ error: 'Match not found' });
    
    if (match.user_a_id !== req.user.id && match.user_b_id !== req.user.id) {
      return res.status(403).json({ error: 'Not part of this match' });
    }
    
    req.match = match;
    next();
  } catch (err) {
    next(err);
  }
};

router.get('/', requireAuth, async (req, res) => {
  try {
    const { rows: matches } = await db.query(`
      SELECT m.id as match_id, p.* 
      FROM matches m
      JOIN profiles p ON (p.user_id = m.user_a_id OR p.user_id = m.user_b_id)
      WHERE (m.user_a_id = $1 OR m.user_b_id = $2) AND p.user_id != $3
    `, [req.user.id, req.user.id, req.user.id]);

    const enriched = [];
    for (const m of matches) {
      const { rows: skillRows } = await db.query('SELECT skill FROM profile_skills WHERE user_id = $1', [m.user_id]);
      const skills = skillRows.map(s => s.skill);
      enriched.push({
        matchId: m.match_id,
        teammate: {
          id: m.user_id,
          name: m.name,
          avatar: m.avatar,
          skills
        }
      });
    }

    res.json(enriched);
  } catch (err) {
    console.error('Fetch matches error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:matchId/room', requireAuth, requireMatchMembership, async (req, res) => {
  const otherUserId = req.match.user_a_id === req.user.id ? req.match.user_b_id : req.match.user_a_id;
  
  try {
    const { rows: profileRows } = await db.query('SELECT name, avatar, bio, branch, year FROM profiles WHERE user_id = $1', [otherUserId]);
    const teammateProfile = profileRows[0];

    const { rows: skillRows } = await db.query('SELECT skill FROM profile_skills WHERE user_id = $1', [otherUserId]);
    const skills = skillRows.map(s => s.skill);

    const { rows: lookingRows } = await db.query('SELECT skill FROM profile_looking_for WHERE user_id = $1', [otherUserId]);
    const lookingFor = lookingRows.map(s => s.skill);
    
    teammateProfile.skills = skills;
    teammateProfile.lookingFor = lookingFor;

    const { rows: yourSelectionsRows } = await db.query('SELECT problem_statement_id FROM match_problem_statement_selections WHERE match_id = $1 AND user_id = $2', [req.match.id, req.user.id]);
    const yourSelections = yourSelectionsRows.map(r => r.problem_statement_id);
      
    const { rows: theirSelectionsRows } = await db.query('SELECT problem_statement_id FROM match_problem_statement_selections WHERE match_id = $1 AND user_id = $2', [req.match.id, otherUserId]);
    const theirSelections = theirSelectionsRows.map(r => r.problem_statement_id);

    const { rows: youSharedRows } = await db.query('SELECT 1 FROM contact_shares WHERE match_id = $1 AND sharing_user_id = $2', [req.match.id, req.user.id]);
    const youShared = youSharedRows[0];

    const { rows: theySharedRows } = await db.query('SELECT 1 FROM contact_shares WHERE match_id = $1 AND sharing_user_id = $2', [req.match.id, otherUserId]);
    const theyShared = theySharedRows[0];
    
    let theirContact = null;
    if (theyShared) {
      const { rows: userRows } = await db.query('SELECT phone_number FROM users WHERE id = $1', [otherUserId]);
      theirContact = userRows[0].phone_number;
    }

    res.json({
      teammate: teammateProfile,
      selections: {
        yours: yourSelections,
        theirs: theirSelections
      },
      contact: {
        youShared: !!youShared,
        theyShared: !!theyShared,
        theirContact
      }
    });
  } catch (err) {
    console.error('Fetch match room error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/:matchId/problem-statements', requireAuth, requireMatchMembership, async (req, res) => {
  const { statementIds } = req.body;
  
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    
    await client.query('DELETE FROM match_problem_statement_selections WHERE match_id = $1 AND user_id = $2', [req.match.id, req.user.id]);
    
    for (const id of statementIds) {
      await client.query('INSERT INTO match_problem_statement_selections (match_id, user_id, problem_statement_id) VALUES ($1, $2, $3)', [req.match.id, req.user.id, id]);
    }

    await client.query('COMMIT');
    res.json({ success: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Update problem statements error:', err);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

router.post('/:matchId/share-contact', requireAuth, requireMatchMembership, async (req, res) => {
  const otherUserId = req.match.user_a_id === req.user.id ? req.match.user_b_id : req.match.user_a_id;
  
  try {
    await db.query('INSERT INTO contact_shares (match_id, sharing_user_id, recipient_user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [req.match.id, req.user.id, otherUserId]);
  } catch (err) {
    console.error('Share contact error:', err);
  }
  
  res.json({ success: true });
});

export default router;
