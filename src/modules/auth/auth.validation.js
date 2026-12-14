import { z } from 'zod'
import { genderEnum } from '../../common/enums/gender.enum.js'
import { logoutActionEnum } from '../../common/enums/logout-action.enum.js'
import { otpSubjectEnum } from '../../common/enums/otp-subject.enum.js'
import { langEnum } from '../../common/enums/lang.enum.js'
import { gf } from '../../common/utils/general-fields.js'
import { getErrorMessage, keys } from '../../common/utils/get-error-message.js'

const passwordConfirmation = (password, confirmPassword) =>
  z.strictObject({ password, confirmPassword }).superRefine((values, context) => {
    if (values.password !== values.confirmPassword) {
      context.addIssue({
        code: 'custom',
        path: ['confirmPassword'],
        message: 'Confirm password does not match password'
      })
    }
  })

const loginBodySchema = (lang) => z.strictObject({
  email: gf.email(lang),
  password: gf.password(lang)
})

export const loginSchema = (lang = langEnum.EN) => z.object({
  body: loginBodySchema(lang)
})

export const signupSchema = (lang = langEnum.EN) => z.object({
  body: loginBodySchema(lang).extend({
    username: z.string({
      error: getErrorMessage(keys.INVALID_TYPE, lang)
    })
      .trim()
      .min(2, { error: 'Username must contain at least 2 characters' })
      .max(100, { error: 'Username must contain 100 characters or fewer' })
      .refine((value) => {
        const [firstName, ...lastNameParts] = value.split(/\s+/)
        const lastName = lastNameParts.join(' ')
        return firstName.length >= 2 && firstName.length <= 50 &&
          (!lastName || (lastName.length >= 2 && lastName.length <= 50))
      }, {
        error: 'Each provided name must contain 2 to 50 characters'
      }),
    phone: gf.phone(lang),
    gender: z.union([
      z.literal(genderEnum.male),
      z.literal(genderEnum.female)
    ], { error: 'Gender must be a valid gender value' }),
    confirmPassword: gf.password(lang)
  }).superRefine((values, context) => {
    if (values.password !== values.confirmPassword) {
      context.addIssue({
        code: 'custom',
        path: ['confirmPassword'],
        message: 'Confirm password does not match password'
      })
    }
  })
})

export const confirmEmailSchema = (lang = langEnum.EN) => z.object({
  body: z.strictObject({
    email: gf.email(lang),
    otp: gf.otp(lang)
  })
})

export const sendOtpSchema = (lang = langEnum.EN) => z.object({
  body: z.strictObject({
    email: gf.email(lang)
  })
})

export const resendOtpSchema = (lang = langEnum.EN) => z.object({
  body: z.strictObject({
    email: gf.email(lang),
    subject: z.enum(otpSubjectEnum)
      .optional()
      .default(otpSubjectEnum.SIGNUP)
  })
})

export const forgotPasswordSchema = (lang = langEnum.EN) => z.object({
  body: z.strictObject({
    email: gf.email(lang)
  })
})

export const verifyForgetPasswordOtpSchema = (lang = langEnum.EN) =>
  confirmEmailSchema(lang)

export const resetPasswordSchema = (lang = langEnum.EN) => z.object({
  body: passwordConfirmation(
    gf.password(lang),
    gf.password(lang)
  ).safeExtend({
    email: gf.email(lang),
    resetToken: z.string({
      error: 'Password reset authorization is required'
    }).regex(/^[0-9a-f]{64}$/, {
      error: 'Password reset authorization is invalid'
    })
  })
})

export const googleLoginSchema = () => z.object({
  body: z.strictObject({
    idToken: gf.googleIdToken()
  })
})

export const logoutSchema = () => z.object({
  body: z.strictObject({
    action: z.enum(logoutActionEnum).optional().default(logoutActionEnum.DEVICE)
  })
})
