import geoip from 'geoip-lite'
import { forbiddenException } from '../utils/exceptions.js'

const localAddresses = new Set(['::1', '127.0.0.1', '::ffff:127.0.0.1'])

export const allowCountries = (countries = ['EG']) => (req, res, next) => {
  const ip = req.ip

  if (localAddresses.has(ip)) {
    return next()
  }

  const country = geoip.lookup(ip)?.country
  if (!country || !countries.includes(country)) {
    forbiddenException('Requests from your country are not allowed')
  }

  return next()
}
