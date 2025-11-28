const axios = require('axios');

// Send message to Graq/Groq API
async function sendToGraqAPI(messages) {
  try {
    const apiUrl = process.env.GRAQ_API_URL || 'https://api.groq.com/openai/v1/chat/completions';
    const apiKey = process.env.GRAQ_API_KEY;
    const model = process.env.GRAQ_MODEL || 'llama-3.3-70b-versatile';

    if (!apiKey) {
      throw new Error('GRAQ_API_KEY is not configured');
    }

    // Validate messages array
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new Error('Messages array is empty or invalid');
    }

    // Ensure all messages have required fields
    const validMessages = messages.filter(msg => 
      msg && 
      typeof msg.role === 'string' && 
      typeof msg.content === 'string' && 
      msg.content.trim().length > 0
    );

    if (validMessages.length === 0) {
      throw new Error('No valid messages to send to AI');
    }

    console.log(`Sending ${validMessages.length} messages to ${apiUrl} with model ${model}`);

    const response = await axios.post(
      apiUrl,
      {
        model: model,
        messages: validMessages,
        temperature: 0.7,
        max_tokens: 2000
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        timeout: 30000 // 30 second timeout
      }
    );

    if (!response.data || !response.data.choices || !response.data.choices[0]) {
      throw new Error('Invalid API response format');
    }

    return response.data.choices[0].message.content;
  } catch (error) {
    const apiError = error.response?.data || error.message;
    console.error('API error:', apiError);
    const normalized = {
      status: error.response?.status,
      code: error.response?.data?.error?.code,
      message:
        error.response?.data?.error?.message ||
        error.response?.data?.message ||
        error.message ||
        'Unknown error'
    };
    if (normalized.status === 401) {
      throw new Error('Invalid API key. Please check your GRAQ_API_KEY in server/.env');
    }
    // Surface the API error details
    throw new Error(`AI error (${normalized.code || 'unknown'}): ${normalized.message}`);
  }
}

// Execute code and get output (for preview)
async function executeCode(code, language) {
  try {
    // For security, we'll use a code execution service or sandbox
    // For now, we'll return a placeholder that indicates code execution
    // In production, use a secure code execution service like Judge0, Piston API, or similar
    
    // Simple validation - only allow safe languages for now
    const allowedLanguages = ['javascript', 'python', 'html', 'css'];
    const lang = language.toLowerCase();
    
    if (!allowedLanguages.includes(lang)) {
      return {
        output: 'Code execution not available for this language',
        error: true
      };
    }

    // In production, integrate with a secure code execution API
    // For now, return a message indicating code was detected
    return {
      output: 'Code execution preview would appear here. In production, integrate with a secure code execution service.',
      language: lang,
      code: code.substring(0, 100) + (code.length > 100 ? '...' : ''),
      note: 'To enable code execution, configure a secure code execution service (e.g., Judge0, Piston API)'
    };
  } catch (error) {
    console.error('Code execution error:', error);
    return {
      output: 'Error executing code',
      error: true
    };
  }
}

module.exports = {
  sendToGraqAPI,
  executeCode
};

