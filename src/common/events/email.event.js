import { sendMail } from '../services/mail.service.js'
import { emailTemplate } from '../templates/email.template.js'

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

  const accepted = delivery.accepted?.some((address) =>
    String(address).toLowerCase() === email.toLowerCase()
  )
  if (!accepted) throw new Error('OTP email was not accepted by the mail server')

  return delivery
}

export const emailDelivery = {
  sendOtp: sendOtpEmail
}
