import express from 'express';
import { db } from '../db/index.js';
import { requireAuth, requireProfileComplete } from '../middleware/auth.js';
import { teamRequestLimiter } from '../middleware/rateLimit.js';

const router = express.Router();

router.post('/', requireAuth, teamRequestLimiter, requireProfileComplete, async (req, res) => {
  const { receiverId } = req.body;
  const senderId = req.user.id;

  if (senderId === receiverId) {
    return res.status(400).json({ error: 'Cannot request yourself' });
  }

  try {
    const { rows: senderRows } = await db.query('SELECT matching_status FROM profiles WHERE user_id = $1', [senderId]);
    const senderProfile = senderRows[0];
    
    const { rows: receiverRows } = await db.query('SELECT matching_status FROM profiles WHERE user_id = $1', [receiverId]);
    const receiverProfile = receiverRows[0];

    if (!senderProfile || senderProfile.matching_status !== 'active' || 
        !receiverProfile || receiverProfile.matching_status !== 'active') {
      return res.status(400).json({ error: 'Both users must be actively matching' });
    }

    const { rows: existingRows } = await db.query('SELECT id, status FROM team_requests WHERE sender_id = $1 AND receiver_id = $2', [senderId, receiverId]);
    const existing = existingRows[0];
    
    if (existing) {
      if (existing.status === 'pending') return res.status(400).json({ error: 'Request already pending' });
      return res.status(400).json({ error: `Request already ${existing.status}` });
    }
    
    const { rows: inverseRows } = await db.query('SELECT id, status FROM team_requests WHERE sender_id = $1 AND receiver_id = $2', [receiverId, senderId]);
    const inverse = inverseRows[0];
    if (inverse && inverse.status === 'pending') {
      return res.status(400).json({ error: 'They already sent you a request. Check your requests!' });
    }

    await db.query('INSERT INTO team_requests (sender_id, receiver_id) VALUES ($1, $2)', [senderId, receiverId]);

    res.json({ success: true });
  } catch (err) {
    console.error('Request creation error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

function calculateComplementScore(currentUserProfile, candidateProfile, currentLookingFor, candidateSkills, currentSkills, candidateLookingFor) {
  let score = 0;
  let reasons = [];

  const theirSkillsYouNeed = candidateSkills.filter(s => currentLookingFor.includes(s));
  const yourSkillsTheyNeed = currentSkills.filter(s => candidateLookingFor.includes(s));

  if (theirSkillsYouNeed.length > 0) {
    score += theirSkillsYouNeed.length * 20;
    reasons.push(`They bring ${theirSkillsYouNeed.join(', ')}, which your team is missing.`);
  }

  if (yourSkillsTheyNeed.length > 0) {
    score += yourSkillsTheyNeed.length * 20;
    reasons.push(`You have ${yourSkillsTheyNeed.join(', ')} that they are looking for.`);
  }

  score = Math.min(score, 100);
  if (score === 0) {
    score = 10;
    reasons.push('Could be an interesting wildcard match.');
  }
  return { score, reasons };
}

router.get('/incoming', requireAuth, async (req, res) => {
  try {
    const { rows: requests } = await db.query(`
      SELECT r.id as request_id, p.* 
      FROM team_requests r
      JOIN profiles p ON r.sender_id = p.user_id
      WHERE r.receiver_id = $1 AND r.status = 'pending'
    `, [req.user.id]);

    const { rows: profileRows } = await db.query('SELECT * FROM profiles WHERE user_id = $1', [req.user.id]);
    const currentUserProfile = profileRows[0];
    
    const { rows: currentSkillRows } = await db.query('SELECT skill FROM profile_skills WHERE user_id = $1', [req.user.id]);
    const currentSkills = currentSkillRows.map(s => s.skill);
    
    const { rows: currentLookingRows } = await db.query('SELECT skill FROM profile_looking_for WHERE user_id = $1', [req.user.id]);
    const currentLookingFor = currentLookingRows.map(s => s.skill);

    const enriched = [];
    for (const reqData of requests) {
      const { rows: skillRows } = await db.query('SELECT skill FROM profile_skills WHERE user_id = $1', [reqData.user_id]);
      const skills = skillRows.map(s => s.skill);
      
      const { rows: lookingRows } = await db.query('SELECT skill FROM profile_looking_for WHERE user_id = $1', [reqData.user_id]);
      const lookingFor = lookingRows.map(s => s.skill);
      
      const { score, reasons } = calculateComplementScore(
        currentUserProfile, reqData,
        currentLookingFor, skills,
        currentSkills, lookingFor
      );

      enriched.push({
        requestId: reqData.request_id,
        sender: {
          id: reqData.user_id,
          name: reqData.name,
          branch: reqData.branch,
          year: reqData.year,
          avatar: reqData.avatar,
          team_size: reqData.team_size,
          gender: reqData.gender,
          skills,
          lookingFor,
          complementScore: score,
          complementReasons: reasons
        }
      });
    }

    res.json(enriched);
  } catch (err) {
    console.error('Fetch incoming requests error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/outgoing', requireAuth, async (req, res) => {
  try {
    const { rows: requests } = await db.query(`
      SELECT r.id as request_id, p.* 
      FROM team_requests r
      JOIN profiles p ON r.receiver_id = p.user_id
      WHERE r.sender_id = $1 AND r.status = 'pending'
    `, [req.user.id]);

    const enriched = [];
    for (const reqData of requests) {
      const { rows: skillRows } = await db.query('SELECT skill FROM profile_skills WHERE user_id = $1', [reqData.user_id]);
      const skills = skillRows.map(s => s.skill);
      
      const { rows: lookingRows } = await db.query('SELECT skill FROM profile_looking_for WHERE user_id = $1', [reqData.user_id]);
      const lookingFor = lookingRows.map(s => s.skill);
      
      enriched.push({
        requestId: reqData.request_id,
        receiver: {
          id: reqData.user_id,
          name: reqData.name,
          branch: reqData.branch,
          year: reqData.year,
          skills,
          lookingFor
        }
      });
    }

    res.json(enriched);
  } catch (err) {
    console.error('Fetch outgoing requests error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/:id/accept', requireAuth, async (req, res) => {
  const requestId = req.params.id;
  
  try {
    const { rows: requestRows } = await db.query('SELECT * FROM team_requests WHERE id = $1 AND receiver_id = $2', [requestId, req.user.id]);
    const request = requestRows[0];
    if (!request) return res.status(404).json({ error: 'Request not found' });
    if (request.status !== 'pending') return res.status(400).json({ error: 'Request is not pending' });

    const client = await db.getClient();
    try {
      await client.query('BEGIN');

      await client.query("UPDATE team_requests SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [requestId]);

      const user_a = Math.min(req.user.id, request.sender_id);
      const user_b = Math.max(req.user.id, request.sender_id);

      const { rows: existingRows } = await client.query("SELECT * FROM matches WHERE user_a_id = $1 AND user_b_id = $2", [user_a, user_b]);
      if (existingRows.length === 0) {
        await client.query("INSERT INTO matches (user_a_id, user_b_id) VALUES ($1, $2)", [user_a, user_b]);
      }

      await client.query('COMMIT');
      res.json({ success: true });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Accept request error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/:id/decline', requireAuth, async (req, res) => {
  const requestId = req.params.id;
  
  try {
    const { rows: requestRows } = await db.query('SELECT * FROM team_requests WHERE id = $1 AND receiver_id = $2', [requestId, req.user.id]);
    const request = requestRows[0];
    if (!request) return res.status(404).json({ error: 'Request not found' });
    if (request.status !== 'pending') return res.status(400).json({ error: 'Request is not pending' });

    await db.query("UPDATE team_requests SET status = 'declined', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [requestId]);
    
    res.json({ success: true });
  } catch (err) {
    console.error('Decline request error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
