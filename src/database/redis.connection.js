import { createClient } from 'redis'
import { REDIS_URI } from '../config/config.service.js'

export const redisClient = createClient({ url: REDIS_URI })

redisClient.on('connect', () => {
  console.log('Redis connection started')
})

redisClient.on('ready', () => {
  console.log('Redis connected successfully')
})

redisClient.on('error', () => {
  console.error('Redis connection or operation failed')
})

export const redisConnect = async () => {
  try {
    await redisClient.connect()
  } catch {
    console.error('Redis connection failed')
    process.exit(1)
  }
}
