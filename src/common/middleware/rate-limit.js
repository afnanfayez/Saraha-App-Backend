import { decrement, expire, increment } from '../services/cache.service.js'
import { tooManyRequestsException } from '../utils/exceptions.js'

export const rateLimit = ({ keyPrefix = 'rate-limit', maxRequests = 5, windowSeconds = 60 } = {}) =>
  async (req, res, next) => {
    const key = `${keyPrefix}:${req.ip}:${req.baseUrl}${req.path}`
    const attempts = await increment({ key })

    if (attempts === 1) {
      await expire({ key, seconds: windowSeconds })
    }

    if (attempts > maxRequests) {
      tooManyRequestsException('Too many requests, please try again later', windowSeconds)
    }

    res.on('finish', () => {
      if (res.statusCode < 400) {
        decrement({ key }).catch(() => {})
      }
    })

    return next()
  }
