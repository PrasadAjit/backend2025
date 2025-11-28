//----------------------------------------------
// chat.js  (SAFE & ERROR-PROOF VERSION)
//----------------------------------------------

const express = require('express');
const jwt = require('jsonwebtoken');
const { pool } = require('../config/database');
const { sendToGraqAPI, executeCode } = require('../services/graqService');
const router = express.Router();

const FREE_MESSAGE_LIMIT = 10;

// Middleware to verify token (optional for free tier)
const verifyTokenOptional = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (token) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
      req.user = decoded;
    } catch (error) {}
  }
  next();
};

//----------------------------------------------
// FIXED: Session Handler (Prevents null sessions)
//----------------------------------------------
async function getOrCreateSession(sessionId, userId) {
  try {
    // 1. Check if session exists
    const [rows] = await pool.query(
      "SELECT * FROM sessions WHERE session_id = ? AND user_id = ?",
      [sessionId, userId]
    );

    if (rows.length > 0) {
      return rows[0];
    }

    // 2. If not found → create new session
    await pool.query(
      `
      INSERT INTO sessions (session_id, user_id, message_count)
      VALUES (?, ?, 0)
      `,
      [sessionId, userId]
    );

    // 3. Return newly created session
    const [newSession] = await pool.query(
      "SELECT * FROM sessions WHERE session_id = ? AND user_id = ?",
      [sessionId, userId]
    );

    return newSession[0];
  } catch (error) {
    console.error("SESSION ERROR:", error);
    throw error;
  }
}

async function clearGuestHistoryAfterLogin(sessionId) {
  try {
    await pool.execute(
      "DELETE FROM messages WHERE session_id = ? AND user_id IS NULL",
      [sessionId]
    );
    await pool.execute(
      "DELETE FROM sessions WHERE session_id = ? AND user_id IS NULL",
      [sessionId]
    );
  } catch (err) {
    console.error("Error clearing guest history:", err);
  }
}

//---------------------------------------------------------
// FIXED: Prevent "Cannot read message_count of undefined"
//---------------------------------------------------------
async function canSendMessage(sessionId, userId = null) {
  const session = await getOrCreateSession(sessionId, userId);

  // Fallback safety
  const messageCount = Number(session?.message_count || 0);

  if (userId) {
    return { allowed: true, messageCount };
  }

  if (messageCount < FREE_MESSAGE_LIMIT) {
    return {
      allowed: true,
      messageCount,
      remaining: FREE_MESSAGE_LIMIT - messageCount
    };
  }

  return { allowed: false, messageCount, requiresLogin: true };
}

//---------------------------------------------------------
// SEND MESSAGE
//---------------------------------------------------------
router.post('/message', verifyTokenOptional, async (req, res) => {
  try {
    const { message, sessionId } = req.body;
    const userId = req.user?.userId || null;

    if (!message || !sessionId) {
      return res.status(400).json({ error: 'Message and sessionId are required' });
    }

    // 🔥 FIX: When user logs in, delete old guest messages
    if (userId) {
      await clearGuestHistoryAfterLogin(sessionId);
    }


    const canSend = await canSendMessage(sessionId, userId);

    if (!canSend.allowed) {
      return res.status(403).json({
        error: 'Free message limit reached',
        requiresLogin: true,
        message: 'Please login to continue using Source AI'
      });
    }

    await pool.execute(
      'INSERT INTO messages (session_id, user_id, role, content) VALUES (?, ?, ?, ?)',
      [sessionId, userId, 'user', message]
    );
    
    let messages;
    if (userId) {
      [messages] = await pool.execute(
        'SELECT role, content FROM messages WHERE user_id = ? ORDER BY created_at ASC LIMIT 20',
        [userId]
      );
    } else {
      [messages] = await pool.execute(
        'SELECT role, content FROM messages WHERE session_id = ? AND user_id IS NULL ORDER BY created_at ASC LIMIT 20',
        [sessionId]
      );
    }

    const conversationHistory = messages
      .filter(msg => msg && msg.role && msg.content)
      .map(msg => ({ role: msg.role, content: msg.content.trim() }))
      .filter(msg => msg.content.length > 0);

    if (
      conversationHistory.length === 0 ||
      conversationHistory[conversationHistory.length - 1].role !== 'user'
    ) {
      conversationHistory.push({
        role: 'user',
        content: message.trim()
      });
    }

    let aiResponse;
    try {
      aiResponse = await sendToGraqAPI(conversationHistory);
      if (!aiResponse || aiResponse.trim().length === 0) {
        throw new Error('AI returned empty response');
      }
    } catch (apiError) {
      await pool.execute(
        `DELETE FROM messages
         WHERE session_id = ?
         AND (user_id = ? OR user_id IS NULL)
         AND role = 'user'
         AND content = ?
         ORDER BY id DESC LIMIT 1`,
        [sessionId, userId, message]
      );
      throw apiError;
    }

    const codeBlocks = extractCodeBlocks(aiResponse);
    let codeOutput = null;
    let isCode = false;

    if (codeBlocks.length > 0) {
      isCode = true;
      codeOutput = await executeCode(codeBlocks[0].code, codeBlocks[0].language);
    }

    await pool.execute(
      'INSERT INTO messages (session_id, user_id, role, content, is_code, code_output) VALUES (?, ?, ?, ?, ?, ?)',
      [
        sessionId,
        userId,
        'assistant',
        aiResponse,
        isCode,
        codeOutput ? JSON.stringify(codeOutput) : null
      ]
    );

    await pool.execute(
      `UPDATE sessions SET message_count = message_count + 1 
       WHERE session_id = ? AND ${userId ? "user_id = ?" : "user_id IS NULL"}`,
      userId ? [sessionId, userId] : [sessionId]
    );

    res.json({
      response: aiResponse,
      isCode,
      codeOutput,
      messageCount: canSend.messageCount + 1,
      remaining: userId ? null : FREE_MESSAGE_LIMIT - (canSend.messageCount + 1)
    });

  } catch (error) {
    console.error('========== CHAT ERROR ==========');
    console.error('Error message:', error?.message);
    console.error('Error stack:', error?.stack);

    res.status(500).json({
      error: 'Internal server error',
      details: error?.message,
      type: error?.name,
      timestamp: new Date().toISOString()
    });
  }
});

//---------------------------------------------------------
// HISTORY
//---------------------------------------------------------
router.get('/history/:sessionId', verifyTokenOptional, async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user?.userId || null;

    // 🔥 FIX: If logged in → clear old guest chat always
    if (userId) {
      await clearGuestHistoryAfterLogin(sessionId);
    }

    const session = await getOrCreateSession(sessionId, userId);

    const messageCount = Number(session?.message_count || 0);
    const canSend = await canSendMessage(sessionId, userId);

    let messages;
    if (userId) {
      [messages] = await pool.execute(
        'SELECT id, role, content, is_code, code_output, created_at FROM messages WHERE user_id = ? ORDER BY created_at ASC',
        [userId]
      );
    } else {
      [messages] = await pool.execute(
        'SELECT id, role, content, is_code, code_output, created_at FROM messages WHERE session_id = ? AND user_id IS NULL ORDER BY created_at ASC',
        [sessionId]
      );
    }

    res.json({
      messages: messages.map(msg => ({
        id: msg.id,
        role: msg.role,
        content: msg.content,
        isCode: msg.is_code,
        codeOutput: msg.code_output ? JSON.parse(msg.code_output) : null,
        createdAt: msg.created_at
      })),
      canSend: canSend.allowed,
      messageCount,
      remaining: userId ? null : canSend.remaining
    });

  } catch (error) {
    console.error('History error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});


//---------------------------------------------------------
function extractCodeBlocks(text) {
  const codeBlockRegex = /```(\w+)?\n([\s\S]*?)```/g;
  const blocks = [];
  let match;
  while ((match = codeBlockRegex.exec(text)) !== null) {
    blocks.push({
      language: match[1] || 'text',
      code: match[2]
    });
  }
  return blocks;
}

module.exports = router;
