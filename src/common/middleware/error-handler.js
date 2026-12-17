import { ZodError } from 'zod'

export const globalErrorHandler = (error, req, res, next) => {
  const isValidationError = error instanceof ZodError
  const isMalformedJson = error?.type === 'entity.parse.failed'
  const requestedStatus = Number(error?.status ?? error?.statusCode ?? error?.cause)
  const status = isValidationError || isMalformedJson
    ? 400
    : Number.isInteger(requestedStatus) && requestedStatus >= 400 && requestedStatus <= 599
      ? requestedStatus
      : 500
  const isProduction = process.env.NODE_ENV === 'production'
  const message = isValidationError
    ? error.issues
    : isMalformedJson
      ? 'Invalid JSON body'
      : error.message || 'Something went wrong'

  if (Number.isSafeInteger(error?.retryAfter) && error.retryAfter > 0) {
    res.set('Retry-After', String(error.retryAfter))
  }

  res.status(status).json({
    message,
    ...(isProduction ? {} : { stack: error.stack })
  })
}
