import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { OAuth2Client } from 'google-auth-library'
import userRepo from '../../database/repo/user.repo.js'
import { providerEnum } from '../../common/enums/provider.enum.js'
import {
  applicationException,
  conflictException,
  notFoundException,
  unauthorizedException,
  tooManyRequestsException
} from '../../common/utils/exceptions.js'
import { logoutActionEnum } from '../../common/enums/logout-action.enum.js'
import { otpSubjectEnum } from '../../common/enums/otp-subject.enum.js'
import {
  set,
  setIfNotExists,
  get,
  getDel,
  del,
  ttl as getCacheTtl,
  exists,
  expire,
  increment,
  deleteByPrefix,
  getOtpCacheKey,
  getOtpTrailsCacheKey,
  getWrongOtpTrailsCacheKey,
  getUserBlockCacheKey,
  getPasswordResetAuthorizationCacheKey,
  getRevokedTokenCacheKey,
  getRevokedTokenCachePrefix
} from '../../common/services/cache.service.js'
import { emailDelivery } from '../../common/events/email.event.js'
import {
  createLoginTokens,
  encryption,
  myCompare,
  myHash
} from '../../common/security/index.js'
import {
  ACCESS_EXPIRATION,
  ENC_KEY,
  GOOGLE_CLIENT_ID,
  MAX_TRIALS
} from '../../config/config.service.js'

const googleClient = new OAuth2Client()
const OTP_TTL_SECONDS = 300
const PASSWORD_RESET_AUTH_TTL_SECONDS = 600
const ATTEMPT_TTL_SECONDS = 900
const maxTrials = Number(MAX_TRIALS) > 0 ? Number(MAX_TRIALS) : 5

const otpEmailContent = Object.freeze({
  [otpSubjectEnum.SIGNUP]: {
    subject: 'Confirm your email',
    title: 'Confirm your email',
    message: 'Use the code below to confirm your email address.'
  },
  [otpSubjectEnum.FORGOT_PASSWORD]: {
    subject: 'Reset your password',
    title: 'Reset your password',
    message: 'Use the code below to reset your password.'
  }
})

const otpDigest = ({ otp, userId, subject }) => createHmac(
  'sha256',
  Buffer.from(ENC_KEY, 'hex')
).update(String(userId) + ':' + subject + ':' + otp).digest('hex')

const resetTokenDigest = (token) =>
  createHash('sha256').update(token).digest('hex')

const safeDigestEqual = (stored, candidate) => {
  if (
    typeof stored !== 'string' ||
    typeof candidate !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(stored) ||
    !/^[a-f0-9]{64}$/i.test(candidate)
  ) {
    return false
  }

  return timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(candidate, 'hex'))
}

const credentialsChangedAt = () =>
  new Date((Math.floor(Date.now() / 1000) + 1) * 1000)

export const checkIfUserBlocked = async (userId, subject) => {
  const key = getUserBlockCacheKey(userId, subject)

  if (await exists({ key })) {
    const remainingSeconds = await getCacheTtl({ key })
    const waitMinutes = Math.max(1, Math.ceil(remainingSeconds / 60))
    tooManyRequestsException('Too many attempts. Try again in ' + waitMinutes + ' minutes')
  }
}

const setBlock = async (userId, subject) => {
  await set({
    key: getUserBlockCacheKey(userId, subject),
    value: true,
    ttl: ATTEMPT_TTL_SECONDS
  })
  await checkIfUserBlocked(userId, subject)
}

const recordSendAttempt = async (userId, subject) => {
  const key = getOtpTrailsCacheKey(userId, subject)
  const attempts = await increment({ key })

  if (attempts === 1) {
    await expire({ key, seconds: ATTEMPT_TTL_SECONDS })
  }

  if (attempts > maxTrials) {
    await setBlock(userId, subject)
  }
}

const recordWrongOtpAttempt = async (userId, subject) => {
  const key = getWrongOtpTrailsCacheKey(userId, subject)
  const attempts = await increment({ key })

  if (attempts === 1) {
    await expire({ key, seconds: ATTEMPT_TTL_SECONDS })
  }

  if (attempts >= maxTrials) {
    await setBlock(userId, subject)
  }
}

const clearOtpAttemptState = async (userId, subject) => {
  await Promise.all([
    del({ key: getOtpTrailsCacheKey(userId, subject) }),
    del({ key: getWrongOtpTrailsCacheKey(userId, subject) }),
    del({ key: getUserBlockCacheKey(userId, subject) })
  ])
}

const findResettableUser = async (email) => {
  const user = await userRepo.findOne({ filter: { email } })

  if (
    !user ||
    !user.confirmEmail ||
    user.provider !== providerEnum.system ||
    !user.password
  ) {
    return null
  }

  return user
}

const getConfirmedSystemUser = async (email) => {
  const user = await findResettableUser(email)
  if (!user) unauthorizedException('Invalid or expired password reset request')
  return user
}

const compareOtp = (storedDigest, { otp, user, subject }) =>
  safeDigestEqual(storedDigest, otpDigest({
    otp,
    userId: user.id,
    subject
  }))

const verifyOtp = async ({ user, otp, subject, consume = false }) => {
  await checkIfUserBlocked(user.id, subject)

  const key = getOtpCacheKey(user.id, subject)
  const cachedDigest = await get({ key })

  if (!compareOtp(cachedDigest, { otp, user, subject })) {
    await recordWrongOtpAttempt(user.id, subject)
    unauthorizedException('Invalid or expired OTP')
  }

  if (consume) {
    const consumedDigest = await getDel({ key })
    if (!compareOtp(consumedDigest, { otp, user, subject })) {
      unauthorizedException('Invalid or expired OTP')
    }
  }

  return key
}

export const createAndSendOTP = async ({
  user,
  subject,
  title,
  message,
  emailSubject
}) => {
  await checkIfUserBlocked(user.id, subject)
  await recordSendAttempt(user.id, subject)

  const otp = String(randomInt(0, 10000)).padStart(4, '0')
  const content = otpEmailContent[subject] ?? {}
  const key = getOtpCacheKey(user.id, subject)
  const digest = otpDigest({ otp, userId: user.id, subject })

  await set({
    key,
    value: digest,
    ttl: OTP_TTL_SECONDS
  })
  if (subject === otpSubjectEnum.FORGOT_PASSWORD) {
    await del({ key: getPasswordResetAuthorizationCacheKey(user.id) })
  }

  try {
    await emailDelivery.sendOtp({
      email: user.email,
      otp,
      subject: emailSubject ?? content.subject,
      title: title ?? content.title,
      message: message ?? content.message,
      expiresIn: '5 minutes'
    })
  } catch {
    const currentDigest = await get({ key })
    if (safeDigestEqual(currentDigest, digest)) {
      const removedDigest = await getDel({ key })
      if (!safeDigestEqual(removedDigest, digest)) {
        applicationException({
          message: 'Unable to send OTP email',
          cause: 502
        })
      }
    }
    applicationException({
      message: 'Unable to send OTP email',
      cause: 502
    })
  }
}

export const signup = async (data) => {
  const existingUser = await userRepo.findOne({ filter: { email: data.email } })
  if (existingUser) conflictException('User already exists')

  const { confirmPassword, ...userData } = data
  userData.password = await myHash({ plainText: data.password })
  userData.phone = encryption(data.phone)

  let user
  try {
    user = await userRepo.create({ data: userData })
  } catch (error) {
    if (error?.code === 11000) conflictException('User already exists')
    throw error
  }

  await createAndSendOTP({
    user,
    subject: otpSubjectEnum.SIGNUP
  })

  return user
}

export const login = async (data) => {
  const user = await userRepo.findOne({
    filter: { email: data.email },
    projection: {
      email: 1,
      password: 1,
      role: 1,
      confirmEmail: 1,
      provider: 1,
      changeCredentialsAt: 1
    }
  })

  if (!user?.password || user.provider !== providerEnum.system) {
    notFoundException('User not found')
  }

  const match = await myCompare({
    plainText: data.password,
    cipherText: user.password
  })

  if (!match) notFoundException('User not found')

  if (!user.confirmEmail) {
    await createAndSendOTP({
      user,
      subject: otpSubjectEnum.SIGNUP
    })
    unauthorizedException('Please confirm your email first')
  }

  return createLoginTokens(user)
}

const revokeToken = async ({ sub, jti, exp }) => {
  const ttl = exp - Math.floor(Date.now() / 1000)

  if (ttl <= 0) unauthorizedException('Invalid or expired token')

  const result = await setIfNotExists({
    key: getRevokedTokenCacheKey({ userId: sub, jti }),
    value: true,
    ttl
  })

  if (result !== 'OK') unauthorizedException('Token revoked')
}

export const rotateToken = async (user, decoded) => {
  if (!Number.isInteger(decoded?.iat) || !Number.isInteger(decoded?.exp)) {
    unauthorizedException('Invalid token')
  }

  const accessExpiresAt = (decoded.iat + ACCESS_EXPIRATION) * 1000
  if (Date.now() < accessExpiresAt) conflictException('Access token still valid')

  const tokens = createLoginTokens(user)
  await revokeToken(decoded)
  return tokens
}

export const logout = async ({
  user,
  decoded,
  action = logoutActionEnum.DEVICE
}) => {
  if (action === logoutActionEnum.ALL) {
    await userRepo.findByIdAndUpdate({
      id: user.id,
      update: { $set: { changeCredentialsAt: credentialsChangedAt() } }
    })
    await deleteByPrefix({ prefix: getRevokedTokenCachePrefix(user.id) })
    return
  }

  await revokeToken(decoded)
}

export const confirmEmail = async ({ email, otp }) => {
  const user = await userRepo.findOne({ filter: { email } })
  if (!user) notFoundException('User not found')
  if (user.confirmEmail) conflictException('Email is already confirmed')

  await verifyOtp({
    user,
    otp,
    subject: otpSubjectEnum.SIGNUP,
    consume: true
  })

  await userRepo.findByIdAndUpdate({
    id: user.id,
    update: { $set: { confirmEmail: new Date() } }
  })
  await clearOtpAttemptState(user.id, otpSubjectEnum.SIGNUP)
}

export const sendOtp = async ({ email }) => {
  const user = await userRepo.findOne({ filter: { email } })

  if (
    !user ||
    user.provider !== providerEnum.system ||
    user.confirmEmail
  ) return

  await createAndSendOTP({
    user,
    subject: otpSubjectEnum.SIGNUP
  })
}

export const resendOtp = async ({ email, subject = otpSubjectEnum.SIGNUP }) => {
  const user = await userRepo.findOne({ filter: { email } })

  // Keep resend responses uniform for unknown and ineligible accounts.
  if (!user) return
  if (subject === otpSubjectEnum.SIGNUP) {
    if (user.provider !== providerEnum.system || user.confirmEmail) return
  } else if (subject === otpSubjectEnum.FORGOT_PASSWORD) {
    if (!user.confirmEmail || user.provider !== providerEnum.system || !user.password) return
  }

  await createAndSendOTP({ user, subject })
}

export const forgotPassword = async ({ email }) => {
  const user = await findResettableUser(email)
  if (!user) return

  await createAndSendOTP({
    user,
    subject: otpSubjectEnum.FORGOT_PASSWORD
  })
}

export const verifyForgetPasswordOtp = async ({ email, otp }) => {
  const user = await getConfirmedSystemUser(email)
  await verifyOtp({
    user,
    otp,
    subject: otpSubjectEnum.FORGOT_PASSWORD,
    consume: true
  })

  const resetToken = randomBytes(32).toString('hex')
  await set({
    key: getPasswordResetAuthorizationCacheKey(user.id),
    value: resetTokenDigest(resetToken),
    ttl: PASSWORD_RESET_AUTH_TTL_SECONDS
  })
  await clearOtpAttemptState(user.id, otpSubjectEnum.FORGOT_PASSWORD)

  return {
    resetToken,
    expiresIn: PASSWORD_RESET_AUTH_TTL_SECONDS
  }
}

export const resetPassword = async ({ email, resetToken, password }) => {
  const user = await getConfirmedSystemUser(email)
  const key = getPasswordResetAuthorizationCacheKey(user.id)
  const expectedDigest = resetTokenDigest(resetToken)
  const cachedDigest = await get({ key })

  if (!safeDigestEqual(cachedDigest, expectedDigest)) {
    unauthorizedException('Invalid or expired password reset authorization')
  }

  const consumedDigest = await getDel({ key })
  if (!safeDigestEqual(consumedDigest, expectedDigest)) {
    unauthorizedException('Invalid or expired password reset authorization')
  }

  const hashedPassword = await myHash({ plainText: password })
  const updatedUser = await userRepo.findByIdAndUpdate({
    id: user.id,
    update: {
      $set: {
        password: hashedPassword,
        changeCredentialsAt: credentialsChangedAt()
      }
    }
  })

  if (!updatedUser) notFoundException('User not found')
  await del({ key: getOtpCacheKey(user.id, otpSubjectEnum.FORGOT_PASSWORD) })
  await clearOtpAttemptState(user.id, otpSubjectEnum.FORGOT_PASSWORD)
}

export const verifyGoogleAccount = async (idToken) => {
  if (!Array.isArray(GOOGLE_CLIENT_ID) || GOOGLE_CLIENT_ID.length === 0) {
    applicationException({
      message: 'Google authentication is not configured',
      cause: 503
    })
  }

  try {
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: GOOGLE_CLIENT_ID
    })
    return ticket.getPayload()
  } catch {
    unauthorizedException('Invalid Google token')
  }
}

export const loginWithGmail = async (data) => {
  const payload = await verifyGoogleAccount(data.idToken)
  const {
    email,
    email_verified: emailVerified,
    name,
    picture,
    sub
  } = payload ?? {}

  if (!sub || !email || emailVerified !== true) unauthorizedException('Email not verified')

  const normalizedEmail = email.toLowerCase()
  let user = await userRepo.findOne({ filter: { email: normalizedEmail } })

  if (user && user.provider !== providerEnum.google) {
    conflictException('An account already exists for this email')
  }

  let status = 200
  if (!user) {
    const nameParts = String(name ?? '').trim().split(/\s+/).filter(Boolean)
    let firstName = nameParts.shift() || 'Google'
    let lastName = nameParts.join(' ') || undefined

    if (firstName.length < 2) firstName = 'Google'
    firstName = firstName.slice(0, 50)
    if (lastName?.length < 2) lastName = undefined
    if (lastName) lastName = lastName.slice(0, 50)

    try {
      user = await userRepo.create({
        data: {
          email: normalizedEmail,
          firstName,
          lastName,
          image: picture,
          provider: providerEnum.google
        }
      })
      status = 201
    } catch (error) {
      if (error?.code === 11000) {
        conflictException('An account already exists for this email')
      }
      throw error
    }
  }

  return {
    tokens: createLoginTokens(user),
    status
  }
}
