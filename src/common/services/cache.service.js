import { redisClient } from '../../database/redis.connection.js'

const keyPrefix = 'saraha:'
const getKey = (key) => `${keyPrefix}${key}`

const getExpirationOptions = (ttl, { required = false } = {}) => {
  if (ttl === undefined) {
    if (required) throw new TypeError('Cache TTL must be a positive integer')
    return {}
  }

  const seconds = typeof ttl === 'string' && /^\d+$/.test(ttl)
    ? Number(ttl)
    : ttl
  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    throw new TypeError('Cache TTL must be a positive integer')
  }

  return { EX: seconds }
}

export const getOtpCacheKey = (userId, subject) =>
  `user:${userId}:otp:${subject}`

export const getPasswordResetAuthorizationCacheKey = (userId) =>
  `user:${userId}:password-reset-authorization`

export const getOtpTrailsCacheKey = (userId, subject) =>
  `user:${userId}:otp-trails:${subject}`

export const getWrongOtpTrailsCacheKey = (userId, subject) =>
  `user:${userId}:wrong-otp-trails:${subject}`

export const getUserBlockCacheKey = (userId, subject) =>
  `user:${userId}:block:${subject}`

export const getOtpResendCooldownCacheKey = (emailDigest, subject) =>
  `otp-resend-cooldown:${emailDigest}:${subject}`

export const getRevokedTokenCacheKey = ({ userId, jti }) =>
  `user:${userId}:revoked:${jti}`

export const getRevokedTokenCachePrefix = (userId) =>
  `user:${userId}:revoked:`

export const set = async ({ key, value, ttl }) => {
  const cacheValue = typeof value === 'string' ? value : JSON.stringify(value)
  const options = getExpirationOptions(ttl)
  if (Object.keys(options).length === 0) {
    return await redisClient.set(getKey(key), cacheValue)
  }

  return await redisClient.set(
    getKey(key),
    cacheValue,
    options
  )
}

export const setIfNotExists = async ({ key, value, ttl }) => {
  const cacheValue = typeof value === 'string' ? value : JSON.stringify(value)
  const options = { NX: true, ...getExpirationOptions(ttl, { required: true }) }
  return await redisClient.set(getKey(key), cacheValue, options)
}

export const get = async ({ key }) => {
  const cacheValue = await redisClient.get(getKey(key))

  if (cacheValue === null || !/^[\s]*[\[{]/.test(cacheValue)) {
    return cacheValue
  }

  try {
    return JSON.parse(cacheValue)
  } catch {
    return cacheValue
  }
}

export const getDel = async ({ key }) => {
  return await redisClient.getDel(getKey(key))
}

export const ttl = async ({ key }) => {
  return await redisClient.ttl(getKey(key))
}

export const expire = async ({ key, seconds }) => {
  const options = getExpirationOptions(seconds, { required: true })
  return await redisClient.expire(getKey(key), options.EX)
}

export const exists = async ({ key }) => {
  return (await redisClient.exists(getKey(key))) > 0
}

export const del = async ({ key }) => {
  return await redisClient.del(getKey(key))
}

export const deleteByPrefix = async ({ prefix }) => {
  let deleted = 0
  let batch = []

  for await (const key of redisClient.scanIterator({
    MATCH: `${keyPrefix}${prefix}*`,
    COUNT: 100
  })) {
    // node-redis yields one array of keys per SCAN round, not a single key.
    batch.push(...(Array.isArray(key) ? key : [key]))
    if (batch.length >= 100) {
      deleted += await redisClient.del(batch)
      batch = []
    }
  }

  if (batch.length > 0) deleted += await redisClient.del(batch)
  return deleted
}

export const increment = async ({ key }) => {
  return await redisClient.incr(getKey(key))
}

export const incrementBy = async ({ key, amount = 1 }) => {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new TypeError('Cache increment must be a positive integer')
  }

  return await redisClient.incrBy(getKey(key), amount)
}

const reserveOtpScript = `-- reserve-otp-v1
local blockTtl = redis.call('TTL', KEYS[3])
if blockTtl ~= -2 then
  if blockTtl == -1 then
    redis.call('EXPIRE', KEYS[3], ARGV[4])
    blockTtl = tonumber(ARGV[4])
  end
  return {0, blockTtl, 0}
end

local otpTtl = redis.call('TTL', KEYS[1])
if otpTtl ~= -2 then
  if otpTtl == -1 then
    redis.call('EXPIRE', KEYS[1], ARGV[3])
    otpTtl = tonumber(ARGV[3])
  end
  return {-1, otpTtl, 0}
end

local counterTtl = redis.call('TTL', KEYS[2])
if counterTtl == -1 then
  redis.call('EXPIRE', KEYS[2], ARGV[5])
end
local attempts = redis.call('INCRBY', KEYS[2], 1)
if attempts == 1 then
  redis.call('EXPIRE', KEYS[2], ARGV[5])
end
if attempts > tonumber(ARGV[1]) then
  local created = redis.call('SET', KEYS[3], 'true', 'EX', ARGV[4], 'NX')
  if not created then
    blockTtl = redis.call('TTL', KEYS[3])
  else
    blockTtl = tonumber(ARGV[4])
  end
  return {-2, blockTtl, attempts}
end

redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
if ARGV[6] == '1' then
  redis.call('DEL', KEYS[4])
end
return {1, tonumber(ARGV[3]), attempts}`

const consumeOtpScript = `-- consume-otp-v1
local blockTtl = redis.call('TTL', KEYS[2])
if blockTtl ~= -2 then
  if blockTtl == -1 then
    redis.call('EXPIRE', KEYS[2], ARGV[2])
    blockTtl = tonumber(ARGV[2])
  end
  return {-2, blockTtl}
end

local stored = redis.call('GET', KEYS[1])
if not stored then
  return {-1, 0}
end
if stored == ARGV[1] then
  redis.call('DEL', KEYS[1])
  return {1, 0}
end
return {-1, 0}`

const recordWrongOtpScript = `-- record-wrong-otp-v1
local blockTtl = redis.call('TTL', KEYS[3])
if blockTtl ~= -2 then
  if blockTtl == -1 then
    redis.call('EXPIRE', KEYS[3], ARGV[3])
    blockTtl = tonumber(ARGV[3])
  end
  return {-2, blockTtl, 0}
end

if redis.call('EXISTS', KEYS[1]) == 0 then
  return {-1, 0, 0}
end

local counterTtl = redis.call('TTL', KEYS[2])
if counterTtl == -1 then
  redis.call('EXPIRE', KEYS[2], ARGV[3])
end
local attempts = redis.call('INCRBY', KEYS[2], 1)
if attempts == 1 then
  redis.call('EXPIRE', KEYS[2], ARGV[3])
end
if attempts >= tonumber(ARGV[1]) then
  local created = redis.call('SET', KEYS[3], 'true', 'EX', ARGV[3], 'NX')
  if not created then
    blockTtl = redis.call('TTL', KEYS[3])
  else
    blockTtl = tonumber(ARGV[3])
  end
  return {0, blockTtl, attempts}
end
return {0, 0, attempts}`

const runScript = async ({ script, keys, arguments: args }) =>
  await redisClient.eval(script, {
    keys: keys.map(getKey),
    arguments: args.map(String)
  })

export const reserveOtpForSending = async ({
  otpKey,
  trialsKey,
  blockKey,
  resetAuthorizationKey,
  value,
  maxTrials,
  otpTtl,
  blockTtl,
  trialsTtl,
  invalidateResetAuthorization = false
}) => {
  const result = await runScript({
    script: reserveOtpScript,
    keys: [otpKey, trialsKey, blockKey, resetAuthorizationKey],
    arguments: [
      maxTrials,
      value,
      otpTtl,
      blockTtl,
      trialsTtl,
      invalidateResetAuthorization ? 1 : 0
    ]
  })
  return { status: Number(result[0]), ttl: Number(result[1]), attempts: Number(result[2]) }
}

export const consumeOtpIfUnchanged = async ({
  otpKey,
  blockKey,
  storedValue,
  blockTtl
}) => {
  const result = await runScript({
    script: consumeOtpScript,
    keys: [otpKey, blockKey],
    arguments: [storedValue, blockTtl]
  })
  return { status: Number(result[0]), ttl: Number(result[1]) }
}

export const recordWrongOtpAttempt = async ({
  otpKey,
  wrongTrialsKey,
  blockKey,
  maxTrials,
  blockTtl,
  trialsTtl
}) => {
  const result = await runScript({
    script: recordWrongOtpScript,
    keys: [otpKey, wrongTrialsKey, blockKey],
    arguments: [maxTrials, blockTtl, trialsTtl]
  })
  return { status: Number(result[0]), ttl: Number(result[1]), attempts: Number(result[2]) }
}

export const decrement = async ({ key }) => {
  return await redisClient.decr(getKey(key))
}
