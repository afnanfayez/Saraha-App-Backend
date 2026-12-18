import { Router } from 'express'
import {
  signup,
  login,
  rotateToken,
  loginWithGmail,
  logout,
  confirmEmail,
  sendOtp,
  resendOtp,
  forgotPassword,
  verifyForgetPasswordOtp,
  resetPassword
} from './auth.service.js'
import {
  loginSchema,
  signupSchema,
  logoutSchema,
  confirmEmailSchema,
  sendOtpSchema,
  resendOtpSchema,
  forgotPasswordSchema,
  verifyForgetPasswordOtpSchema,
  resetPasswordSchema,
  googleLoginSchema
} from './auth.validation.js'
import { successResponse } from '../../common/utils/response.js'
import { auth } from '../../common/middleware/authentication.js'
import { validation } from '../../common/middleware/validator.js'
import { allowCountries } from '../../common/middleware/geo-block.js'
import { rateLimit } from '../../common/middleware/rate-limit.js'
import { tokenTypeEnum } from '../../common/enums/token.enum.js'

export const authController = Router({
  caseSensitive: true,
  strict: true,
  mergeParams: true
})

authController.post('/signup', validation(signupSchema), async (req, res) => {
  const user = await signup(req.validated.body)

  return successResponse({
    res,
    status: 201,
    message: 'User created successfully',
    data: {
      userId: user.id,
      email: user.email
    }
  })
})

authController.post(
  '/confirm-email',
  validation(confirmEmailSchema),
  async (req, res) => {
    await confirmEmail(req.validated.body)

    return successResponse({
      res,
      message: 'Email confirmed successfully'
    })
  }
)

authController.post('/send-otp', validation(sendOtpSchema), async (req, res) => {
  await sendOtp(req.validated.body)

  return successResponse({
    res,
    message: 'If the account is eligible, an OTP has been sent'
  })
})

authController.post('/resend-otp', validation(resendOtpSchema), async (req, res) => {
  const result = await resendOtp(req.validated.body)
  if (Number.isSafeInteger(result?.retryAfter) && result.retryAfter > 0) {
    res.set('Retry-After', String(result.retryAfter))
  }

  return successResponse({
    res,
    message: 'If the account is eligible, a new OTP has been sent'
  })
})

authController.post(
  '/forgot-password',
  validation(forgotPasswordSchema),
  async (req, res) => {
    await forgotPassword(req.validated.body)

    return successResponse({
      res,
      message: 'If the account is eligible, a password reset OTP has been sent'
    })
  }
)

authController.post(
  '/verify-forget-password-otp',
  validation(verifyForgetPasswordOtpSchema),
  async (req, res) => {
    const authorization = await verifyForgetPasswordOtp(req.validated.body)

    return successResponse({
      res,
      message: 'OTP verified successfully',
      data: authorization
    })
  }
)

authController.post(
  '/reset-password',
  validation(resetPasswordSchema),
  async (req, res) => {
    await resetPassword(req.validated.body)

    return successResponse({
      res,
      message: 'Password reset successfully'
    })
  }
)

authController.post('/login', allowCountries(['EG']), rateLimit({ keyPrefix: 'login-rate-limit', maxRequests: 5, windowSeconds: 60 }), validation(loginSchema), async (req, res) => {
  const tokens = await login(req.validated.body)

  return successResponse({
    res,
    message: 'User logged in',
    data: tokens
  })
})

authController.post(
  '/login-with-gmail',
  validation(googleLoginSchema),
  async (req, res) => {
    const { tokens, status } = await loginWithGmail(req.validated.body)

    return successResponse({
      res,
      status,
      message: status === 201 ? 'User created successfully' : 'User logged in',
      data: tokens
    })
  }
)

authController.post(
  '/rotate-token',
  auth(tokenTypeEnum.refresh),
  async (req, res) => {
    const tokens = await rotateToken(req.user, req.decoded)

    return successResponse({
      res,
      data: tokens
    })
  }
)

authController.post(
  '/logout',
  auth(tokenTypeEnum.refresh),
  validation(logoutSchema),
  async (req, res) => {
    await logout({
      user: req.user,
      decoded: req.decoded,
      action: req.validated.body.action
    })

    return successResponse({
      res,
      message: 'Logged out successfully'
    })
  }
)
