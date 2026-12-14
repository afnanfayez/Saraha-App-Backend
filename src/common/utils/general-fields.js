import mongoose from 'mongoose'
import { z } from 'zod'
import { getErrorMessage, keys } from './get-error-message.js'

export const gf = Object.freeze({
  email: (lang) => z.string({
    error: getErrorMessage(keys.INVALID_TYPE, lang)
  })
    .trim()
    .email({ error: getErrorMessage(keys.INVALID_EMAIL, lang) })
    .transform((value) => value.toLowerCase()),

  password: (lang) => z.string({
    error: getErrorMessage(keys.INVALID_TYPE, lang)
  })
    .min(5, { error: getErrorMessage(keys.SHORT_PASSWORD, lang) })
    .max(20, { error: 'Password must be 20 characters or fewer' }),

  phone: (lang) => z.string({
    error: getErrorMessage(keys.INVALID_TYPE, lang)
  }).regex(/^\+[1-9]\d{1,14}$/, {
    error: 'Phone must be in E.164 format'
  }),

  otp: (lang) => z.string({
    error: getErrorMessage(keys.INVALID_TYPE, lang)
  }).regex(/^\d{4}$/, { error: 'OTP must be exactly 4 digits' }),

  googleIdToken: () => z.string({
    error: 'Google ID token is required'
  }).min(20, { error: 'Google ID token is invalid' }),

  id: (lang) => {
    const invalidObjectId = getErrorMessage(keys.INVALID_OBJECT_ID, lang)

    return z.string({ error: getErrorMessage(keys.INVALID_TYPE, lang) })
      .regex(/^[0-9a-fA-F]{24}$/, { error: invalidObjectId })
      .refine((value) => mongoose.Types.ObjectId.isValid(value), {
        error: invalidObjectId
      })
  }
})
