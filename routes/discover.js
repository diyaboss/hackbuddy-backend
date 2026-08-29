import express from 'express';
import { db } from '../db/index.js';
import { requireAuth, requireProfileComplete } from '../middleware/auth.js';

const router = express.Router();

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

router.get('/', requireAuth, requireProfileComplete, async (req, res) => {
  try {
    const genderFilter = req.query.gender || 'Everyone';
    const currentUserId = req.user.id;

    const { rows: profileRows } = await db.query('SELECT * FROM profiles WHERE user_id = $1', [currentUserId]);
    const currentUserProfile = profileRows[0];
    if (currentUserProfile.matching_status !== 'active') {
      return res.json([]);
    }

    let query = `
      SELECT p.* FROM profiles p
      JOIN users u ON p.user_id = u.id
      WHERE p.user_id != $1 
        AND p.matching_status = 'active'
        AND p.profile_complete = true
        AND u.role = 'user'
    `;
    
    let paramIndex = 2;
    const params = [currentUserId];

    if (genderFilter !== 'Everyone') {
      query += ` AND p.gender = $${paramIndex++}`;
      params.push(genderFilter);
    }
    
    query += `
      AND p.user_id NOT IN (
        SELECT receiver_id FROM team_requests WHERE sender_id = $${paramIndex++}
        UNION
        SELECT sender_id FROM team_requests WHERE receiver_id = $${paramIndex++} AND status IN ('accepted', 'declined')
        UNION
        SELECT user_b_id FROM matches WHERE user_a_id = $${paramIndex++}
        UNION
        SELECT user_a_id FROM matches WHERE user_b_id = $${paramIndex++}
      )
    `;
    params.push(currentUserId, currentUserId, currentUserId, currentUserId);

    const { rows: candidates } = await db.query(query, params);

    if (candidates.length === 0) {
      return res.json([]);
    }

    const { rows: currentSkillRows } = await db.query('SELECT skill FROM profile_skills WHERE user_id = $1', [currentUserId]);
    const currentSkills = currentSkillRows.map(r => r.skill);
    
    const { rows: currentLookingRows } = await db.query('SELECT skill FROM profile_looking_for WHERE user_id = $1', [currentUserId]);
    const currentLookingFor = currentLookingRows.map(r => r.skill);

    const enrichedCandidates = [];

    // For better performance, we could aggregate, but looping is fine for small candidate sizes
    for (const candidate of candidates) {
      const { rows: candidateSkillRows } = await db.query('SELECT skill FROM profile_skills WHERE user_id = $1', [candidate.user_id]);
      const candidateSkills = candidateSkillRows.map(r => r.skill);

      const { rows: candidateLookingRows } = await db.query('SELECT skill FROM profile_looking_for WHERE user_id = $1', [candidate.user_id]);
      const candidateLookingFor = candidateLookingRows.map(r => r.skill);

      const { score, reasons } = calculateComplementScore(
        currentUserProfile, candidate,
        currentLookingFor, candidateSkills,
        currentSkills, candidateLookingFor
      );

      enrichedCandidates.push({
        id: candidate.user_id,
        name: candidate.name,
        branch: candidate.branch,
        year: candidate.year,
        bio: candidate.bio,
        avatar: candidate.avatar,
        working_style: candidate.working_style,
        skills: candidateSkills,
        lookingFor: candidateLookingFor,
        complementScore: score,
        complementReasons: reasons
      });
    }

    enrichedCandidates.sort((a, b) => b.complementScore - a.complementScore);

    res.json(enrichedCandidates);
  } catch (err) {
    console.error('Discover API error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
