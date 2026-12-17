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
import { EmailEventEnum } from '../../common/enums/email-event.enum.js'
import {
  set,
  setIfNotExists,
  get,
  getDel,
  del,
  ttl as getCacheTtl,
  expire,
  deleteByPrefix,
  reserveOtpForSending,
  consumeOtpIfUnchanged,
  recordWrongOtpAttempt,
  getOtpCacheKey,
  getOtpTrailsCacheKey,
  getWrongOtpTrailsCacheKey,
  getUserBlockCacheKey,
  getOtpResendCooldownCacheKey,
  getPasswordResetAuthorizationCacheKey,
  getRevokedTokenCacheKey,
  getRevokedTokenCachePrefix
} from '../../common/services/cache.service.js'
import { emailEvent } from '../../common/events/email.event.js'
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
const maxTrials = Number.isSafeInteger(Number(MAX_TRIALS)) && Number(MAX_TRIALS) > 0
  ? Number(MAX_TRIALS)
  : 5

const formatDuration = (seconds) => {
  const amount = seconds % 60 === 0 ? seconds / 60 : seconds
  const unit = seconds % 60 === 0 ? 'minute' : 'second'
  return `${amount} ${unit}${amount === 1 ? '' : 's'}`
}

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
  let remainingSeconds = await getCacheTtl({ key })

  if (remainingSeconds === -2) return
  if (remainingSeconds === -1) {
    const repaired = await expire({ key, seconds: ATTEMPT_TTL_SECONDS })
    if (!repaired) return
    remainingSeconds = ATTEMPT_TTL_SECONDS
  }

  if (remainingSeconds > 0) {
    tooManyRequestsException(
      `Too many attempts. Try again in ${formatDuration(remainingSeconds)}`,
      remainingSeconds
    )
  }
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

const throwForOtpVerificationResult = (result) => {
  if (result.status === -2 || (result.status === 0 && result.ttl > 0)) {
    const retryAfter = result.ttl > 0 ? result.ttl : ATTEMPT_TTL_SECONDS
    tooManyRequestsException(
      `Too many incorrect OTP attempts. Try again in ${formatDuration(retryAfter)}`,
      retryAfter
    )
  }

  unauthorizedException('Invalid or expired OTP')
}

const verifyOtp = async ({ user, otp, subject }) => {
  await checkIfUserBlocked(user.id, subject)
  const key = getOtpCacheKey(user.id, subject)
  const blockKey = getUserBlockCacheKey(user.id, subject)
  const candidateDigest = otpDigest({ otp, userId: user.id, subject })
  const storedDigest = await get({ key })

  if (!safeDigestEqual(storedDigest, candidateDigest)) {
    const result = await recordWrongOtpAttempt({
      otpKey: key,
      wrongTrialsKey: getWrongOtpTrailsCacheKey(user.id, subject),
      blockKey,
      maxTrials,
      blockTtl: ATTEMPT_TTL_SECONDS,
      trialsTtl: ATTEMPT_TTL_SECONDS
    })
    throwForOtpVerificationResult(result)
  }

  const result = await consumeOtpIfUnchanged({
    otpKey: key,
    blockKey,
    storedValue: storedDigest,
    blockTtl: ATTEMPT_TTL_SECONDS
  })
  if (result.status !== 1) throwForOtpVerificationResult(result)
  return key
}

export const createAndSendOTP = async ({
  user,
  subject,
  onExistingOtp = 'conflict'
}) => {
  const otp = String(randomInt(0, 10000)).padStart(4, '0')
  const key = getOtpCacheKey(user.id, subject)
  const digest = otpDigest({ otp, userId: user.id, subject })
  const result = await reserveOtpForSending({
    otpKey: key,
    trialsKey: getOtpTrailsCacheKey(user.id, subject),
    blockKey: getUserBlockCacheKey(user.id, subject),
    resetAuthorizationKey: getPasswordResetAuthorizationCacheKey(user.id),
    value: digest,
    maxTrials,
    otpTtl: OTP_TTL_SECONDS,
    blockTtl: ATTEMPT_TTL_SECONDS,
    trialsTtl: ATTEMPT_TTL_SECONDS,
    invalidateResetAuthorization: subject === otpSubjectEnum.FORGOT_PASSWORD
  })

  if (result.status === -1) {
    if (onExistingOtp === 'skip') {
      return { sent: false, retryAfter: result.ttl }
    }

    conflictException('Old OTP still valid', result.ttl)
  }

  if (result.status !== 1) {
    const retryAfter = result.ttl > 0 ? result.ttl : ATTEMPT_TTL_SECONDS
    tooManyRequestsException(
      `Too many OTP requests. Try again in ${formatDuration(retryAfter)}`,
      retryAfter
    )
  }

  const expiresIn = formatDuration(OTP_TTL_SECONDS)
  const eventName = subject === otpSubjectEnum.FORGOT_PASSWORD
    ? EmailEventEnum.FORGOT_PASSWORD
    : EmailEventEnum.SIGNUP

  emailEvent.emit(eventName, {
    email: user.email,
    otp,
    subject,
    expiresIn
  })

  return { sent: true, retryAfter: OTP_TTL_SECONDS }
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
      subject: otpSubjectEnum.SIGNUP,
      onExistingOtp: 'skip'
    })
    unauthorizedException('Please confirm your email first')
  }

  return createLoginTokens(user)
}

const revokeTokens = async ({ sub, jti, exp }) => {
  if (
    typeof sub !== 'string' ||
    !sub ||
    typeof jti !== 'string' ||
    !jti ||
    !Number.isInteger(exp)
  ) {
    unauthorizedException('Invalid token')
  }

  const nowInMilliseconds = Date.now()
  const nowInSeconds = Math.ceil(nowInMilliseconds / 1000)
  const lectureTtl = exp - nowInSeconds
  // Round up the exact remaining lifetime so Redis cannot drop the marker early.
  const ttl = Math.max(
    lectureTtl,
    Math.ceil((exp * 1000 - nowInMilliseconds) / 1000)
  )

  if (!Number.isSafeInteger(ttl) || ttl <= 0) {
    unauthorizedException('Invalid or expired token')
  }

  const result = await setIfNotExists({
    key: getRevokedTokenCacheKey({ userId: sub, jti }),
    value: true,
    ttl
  })

  if (result !== 'OK') unauthorizedException('This token is revoked')
}

export const rotateToken = async (user, decoded) => {
  if (!Number.isInteger(decoded?.iat) || !Number.isInteger(decoded?.exp)) {
    unauthorizedException('Invalid token')
  }

  const accessExpiresAt = (decoded.iat + ACCESS_EXPIRATION) * 1000
  if (Date.now() < accessExpiresAt) conflictException('Access token still valid')

  const tokens = createLoginTokens(user)
  await revokeTokens(decoded)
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

  await revokeTokens(decoded)
}

export const confirmEmail = async ({ email, otp }) => {
  const user = await userRepo.findOne({ filter: { email } })
  if (!user) notFoundException('User not found')
  if (user.provider !== providerEnum.system) unauthorizedException('Invalid or expired OTP')
  if (user.confirmEmail) conflictException('Email is already confirmed')

  await verifyOtp({ user, otp, subject: otpSubjectEnum.SIGNUP })

  await userRepo.findByIdAndUpdate({
    id: user.id,
    update: { $set: { confirmEmail: new Date() } }
  })
}

export const sendOtp = async ({ email }) => {
  const user = await userRepo.findOne({ filter: { email } })

  if (
    !user ||
    user.provider !== providerEnum.system ||
    user.confirmEmail
  ) return

  try {
    await createAndSendOTP({
      user,
      subject: otpSubjectEnum.SIGNUP,
      onExistingOtp: 'skip'
    })
  } catch (error) {
    // Keep this public endpoint's response uniform for unknown and ineligible users.
    if (error?.cause !== 429) throw error
  }
}

export const resendOtp = async ({ email, subject = otpSubjectEnum.SIGNUP }) => {
  const emailDigest = createHmac('sha256', Buffer.from(ENC_KEY, 'hex'))
    .update(email.trim().toLowerCase())
    .digest('hex')
  const cooldownKey = getOtpResendCooldownCacheKey(emailDigest, subject)
  const firstRequest = await setIfNotExists({
    key: cooldownKey,
    value: true,
    ttl: OTP_TTL_SECONDS
  })

  if (firstRequest !== 'OK') {
    let remainingSeconds = await getCacheTtl({ key: cooldownKey })
    if (remainingSeconds === -1) {
      await expire({ key: cooldownKey, seconds: OTP_TTL_SECONDS })
      remainingSeconds = OTP_TTL_SECONDS
    }
    return {
      sent: false,
      retryAfter: remainingSeconds > 0 ? remainingSeconds : OTP_TTL_SECONDS
    }
  }

  const user = await userRepo.findOne({ filter: { email } })

  // Keep the response and retry window independent of account eligibility.
  if (!user) return { sent: false, retryAfter: OTP_TTL_SECONDS }
  if (subject === otpSubjectEnum.SIGNUP) {
    if (user.provider !== providerEnum.system || user.confirmEmail) {
      return { sent: false, retryAfter: OTP_TTL_SECONDS }
    }
  } else if (subject === otpSubjectEnum.FORGOT_PASSWORD) {
    if (!user.confirmEmail || user.provider !== providerEnum.system || !user.password) {
      return { sent: false, retryAfter: OTP_TTL_SECONDS }
    }
  }

  try {
    const result = await createAndSendOTP({ user, subject, onExistingOtp: 'skip' })
    return {
      sent: Boolean(result?.sent),
      retryAfter: OTP_TTL_SECONDS
    }
  } catch (error) {
    // Rate-limit responses stay generic on this unauthenticated email endpoint.
    if (error?.cause !== 429) throw error
    return { sent: false, retryAfter: OTP_TTL_SECONDS }
  }
}

export const forgotPassword = async ({ email }) => {
  const user = await findResettableUser(email)
  if (!user) return

  try {
    await createAndSendOTP({
      user,
      subject: otpSubjectEnum.FORGOT_PASSWORD,
      onExistingOtp: 'skip'
    })
  } catch (error) {
    // Password recovery always keeps a generic response, including when throttled.
    if (error?.cause !== 429) throw error
  }
}

export const verifyForgetPasswordOtp = async ({ email, otp }) => {
  const user = await getConfirmedSystemUser(email)
  await verifyOtp({
    user,
    otp,
    subject: otpSubjectEnum.FORGOT_PASSWORD
  })

  const resetToken = randomBytes(32).toString('hex')
  await set({
    key: getPasswordResetAuthorizationCacheKey(user.id),
    value: resetTokenDigest(resetToken),
    ttl: PASSWORD_RESET_AUTH_TTL_SECONDS
  })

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
