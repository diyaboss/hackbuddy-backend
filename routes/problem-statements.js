import express from 'express';
import { db } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

router.get('/', requireAuth, async (req, res) => {
  try {
    const { rows: statements } = await db.query('SELECT id, code, title, description FROM problem_statements WHERE active = true');
    res.json(statements);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
