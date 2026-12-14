import { redisClient } from '../../database/redis.connection.js'

const keyPrefix = 'saraha:'
const getKey = (key) => `${keyPrefix}${key}`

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

export const getRevokedTokenCacheKey = ({ userId, jti }) =>
  `user:${userId}:revoked:${jti}`

export const getRevokedTokenCachePrefix = (userId) =>
  `user:${userId}:revoked:`

export const set = async ({ key, value, ttl }) => {
  const cacheValue = typeof value === 'string' ? value : JSON.stringify(value)
  const options = Number(ttl) > 0 ? { EX: Number(ttl) } : undefined

  if (options) {
    return await redisClient.set(getKey(key), cacheValue, options)
  }

  return await redisClient.set(getKey(key), cacheValue)
}

export const setIfNotExists = async ({ key, value, ttl }) => {
  const cacheValue = typeof value === 'string' ? value : JSON.stringify(value)
  const options = { NX: true }
  if (Number(ttl) > 0) options.EX = Number(ttl)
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
  return await redisClient.expire(getKey(key), Number(seconds))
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
    batch.push(key)
    if (batch.length === 100) {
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
