import jwt from 'jsonwebtoken'
import { randomUUID } from 'node:crypto'
import {
  ACCESS_ADMIN_SECRET,
  ACCESS_EXPIRATION,
  ACCESS_USER_SECRET,
  REFRESH_ADMIN_SECRET,
  REFRESH_EXPIRATION,
  REFRESH_USER_SECRET
} from '../../config/config.service.js'
import { roleEnum } from '../enums/role.enum.js'
import { tokenTypeEnum } from '../enums/token.enum.js'
import {
  exists,
  getRevokedTokenCacheKey
} from '../services/cache.service.js'
import { unauthorizedException } from '../utils/exceptions.js'
import userRepo from '../../database/repo/user.repo.js'

export const createToken = ({
  payload = {},
  secret,
  options = {}
}) => {
  return jwt.sign(payload, secret, options)
}

export const getSecret = (
  tokenType = tokenTypeEnum.access,
  role = roleEnum.user
) => {
  let secrets

  switch (role) {
    case roleEnum.admin:
      secrets = {
        access: ACCESS_ADMIN_SECRET,
        refresh: REFRESH_ADMIN_SECRET
      }
      break
    default:
      secrets = {
        access: ACCESS_USER_SECRET,
        refresh: REFRESH_USER_SECRET
      }
  }

  switch (tokenType) {
    case tokenTypeEnum.refresh:
      return secrets.refresh
    default:
      return secrets.access
  }
}

export const verifyToken = async ({
  token,
  tokenType = tokenTypeEnum.access
}) => {
  if (!Object.values(tokenTypeEnum).includes(tokenType)) {
    unauthorizedException('Invalid token type')
  }

  const decoded = jwt.decode(token)
  if (!decoded || typeof decoded !== 'object') {
    unauthorizedException('Invalid or expired token')
  }

  const audience = Array.isArray(decoded?.aud) ? decoded.aud[0] : decoded?.aud
  const role = Number(audience)
  const secret = getSecret(tokenType, role)

  let verifiedPayload
  try {
    verifiedPayload = jwt.verify(token, secret)
  } catch {
    unauthorizedException('Invalid or expired token')
  }

  if (
    typeof verifiedPayload.sub !== 'string' ||
    !verifiedPayload.sub ||
    typeof verifiedPayload.jti !== 'string' ||
    !verifiedPayload.jti ||
    !Number.isInteger(verifiedPayload.iat) ||
    !Number.isInteger(verifiedPayload.exp)
  ) {
    unauthorizedException('Invalid token')
  }

  const isRevoked = await exists({
    key: getRevokedTokenCacheKey({
      userId: verifiedPayload.sub,
      jti: verifiedPayload.jti
    })
  })

  if (isRevoked) {
    unauthorizedException('This token is revoked')
  }

  const user = await userRepo.findById({ id: verifiedPayload.sub })
  if (!user) {
    unauthorizedException('Invalid token')
  }

  const credentialsChangedAtSeconds = user.changeCredentialsAt
    ? Math.floor(user.changeCredentialsAt.getTime() / 1000)
    : null

  if (
    credentialsChangedAtSeconds !== null &&
    verifiedPayload.iat < credentialsChangedAtSeconds
  ) {
    unauthorizedException('This token is revoked')
  }

  return verifiedPayload
}

export const createLoginTokens = (user) => {
  const jti = randomUUID()
  const currentTime = Math.floor(Date.now() / 1000)
  const credentialChangeTime = user.changeCredentialsAt
    ? Math.floor(new Date(user.changeCredentialsAt).getTime() / 1000)
    : 0
  const issuedAt = Math.max(currentTime, credentialChangeTime)

  const accessToken = createToken({
    payload: { iat: issuedAt },
    secret: getSecret(tokenTypeEnum.access, user.role),
    options: {
      subject: user.id,
      audience: [String(user.role)],
      expiresIn: ACCESS_EXPIRATION,
      jwtid: jti
    }
  })

  const refreshToken = createToken({
    payload: { iat: issuedAt },
    secret: getSecret(tokenTypeEnum.refresh, user.role),
    options: {
      subject: user.id,
      audience: [String(user.role)],
      expiresIn: REFRESH_EXPIRATION,
      jwtid: jti
    }
  })

  return { accessToken, refreshToken }
}
