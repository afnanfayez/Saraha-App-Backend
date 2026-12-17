import { EventEmitter } from 'node:events'
import { EmailEventEnum } from '../enums/email-event.enum.js'
import { otpSubjectEnum } from '../enums/otp-subject.enum.js'
import { sendMail } from '../services/mail.service.js'
import { emailTemplate } from '../templates/email.template.js'

export const emailEvent = new EventEmitter()

const isAccepted = (delivery, email) => delivery.accepted?.some((address) =>
  String(address).toLowerCase() === email.toLowerCase()
)

const emailContent = Object.freeze({
  [otpSubjectEnum.SIGNUP]: {
    subject: 'Confirm Email',
    title: 'Confirm your email',
    message: 'Use the code below to confirm your email address.'
  },
  [otpSubjectEnum.FORGOT_PASSWORD]: {
    subject: 'Reset your password',
    title: 'Reset your password',
    message: 'Use the code below to reset your password.'
  }
})

export const otpEmailListener = async (
  { email, otp, expiresIn, subject },
  mailer = sendMail
) => {
  const content = emailContent[subject]
  if (!content) return

  try {
    const delivery = await mailer({
      receivers: { to: email },
      subject: content.subject,
      html: emailTemplate({
        title: content.title,
        message: content.message,
        otp,
        expiresIn
      })
    })

    if (!isAccepted(delivery, email)) {
      throw new Error('OTP email was not accepted')
    }
  } catch {
    console.error('OTP email delivery failed')
  }
}

export const signupEmailListener = (payload, mailer = sendMail) =>
  otpEmailListener({ ...payload, subject: otpSubjectEnum.SIGNUP }, mailer)

export const forgotPasswordEmailListener = (payload, mailer = sendMail) =>
  otpEmailListener({ ...payload, subject: otpSubjectEnum.FORGOT_PASSWORD }, mailer)

emailEvent.on(EmailEventEnum.SIGNUP, otpEmailListener)
emailEvent.on(EmailEventEnum.FORGOT_PASSWORD, otpEmailListener)

export const sendOtpEmail = async ({
  email,
  otp,
  subject,
  title,
  message,
  expiresIn
}) => {
  const delivery = await sendMail({
    receivers: { to: email },
    subject: subject ?? 'Confirm your email',
    html: emailTemplate({
      title: title ?? 'Confirm your email',
      message: message ?? 'Use the code below to confirm your email address.',
      otp,
      expiresIn: expiresIn ?? '5 minutes'
    })
  })

  if (!isAccepted(delivery, email)) {
    throw new Error('OTP email was not accepted by the mail server')
  }

  return delivery
}

export const emailDelivery = {
  sendOtp: sendOtpEmail
}
