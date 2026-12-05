// Runs before every test file: use the separate test database, never the dev one.
require('dotenv').config();
process.env.NODE_ENV = 'test';
if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL must be set in .env to run tests');
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
// Tests never call the real AI providers (that would use up the free daily limits and make tests flaky).
// Tests that check the AI pipeline set their own fake keys and fake replies.
process.env.GEMINI_API_KEY = '';
process.env.GROQ_API_KEY = '';
