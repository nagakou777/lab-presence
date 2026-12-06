// backend/cache/weatherCache.js
// Lightweight weather cache: uses Redis if REDIS_URL provided, otherwise in-memory.

let redisClient = null;
let inMemory = { weather: null };

const useRedis = !!process.env.REDIS_URL;

if (useRedis) {
  try {
    const Redis = require('ioredis');
    redisClient = new Redis(process.env.REDIS_URL);
  } catch (e) {
    console.warn('ioredis not available; falling back to in-memory cache');
  }
}

const CACHE_KEY = 'dakoku:weather';
const DEFAULT_TTL_SECONDS = 6 * 60 * 60; // 6 hours

async function set(value) {
  const payload = JSON.stringify(value || {});
  if (redisClient) {
    try {
      await redisClient.set(CACHE_KEY, payload, 'EX', DEFAULT_TTL_SECONDS);
      return;
    } catch (err) {
      console.warn('Redis set failed, falling back to memory:', err.message);
    }
  }
  inMemory.weather = { value, expiresAt: Date.now() + (DEFAULT_TTL_SECONDS * 1000) };
}

async function get() {
  if (redisClient) {
    try {
      const raw = await redisClient.get(CACHE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (err) {
      console.warn('Redis get failed, falling back to memory:', err.message);
    }
  }

  const entry = inMemory.weather;
  if (!entry) return null;
  if (entry.expiresAt && Date.now() > entry.expiresAt) {
    inMemory.weather = null;
    return null;
  }
  return entry.value || null;
}

module.exports = { set, get };
