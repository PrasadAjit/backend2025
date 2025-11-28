const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const db = require('./config/database');
const authRoutes = require('./routes/auth');
const chatRoutes = require('./routes/chat');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// CORS
app.use(cors({
  origin: "*",
  methods: "GET, POST, PUT, DELETE"
}));

// JSON middleware
app.use(express.json());

// Initialize database
db.initializeDatabase();

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/chat', chatRoutes);

// Root route
app.get('/', (req, res) => {
  res.json({
    message: 'Source AI API - Powered by Zerokost',
    endpoints: {
      health: '/api/health',
      auth: '/api/auth',
      chat: '/api/chat'
    }
  });
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Source AI API is running' });
});

app.get('/api/test-ai', async (req, res) => {
  try {
    const { sendToGraqAPI } = require('./services/graqService');
    const testResponse = await sendToGraqAPI([
      { role: 'user', content: 'Say hello in one word' }
    ]);

    res.json({
      status: 'success',
      message: 'AI API is working',
      response: testResponse
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message,
      details: error.response?.data || 'No additional details'
    });
  }
});


app.use((err, req, res, next) => {
  console.error('Error:', err);
  res.status(500).json({
    error: 'Internal server error',
    message: err.message
  });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`API available at http://localhost:${PORT}`);
});
